import crypto from "node:crypto";
import fs from "node:fs/promises";
import express from "express";
import { v2 as cloudinary } from "cloudinary";
import { fileTypeFromFile } from "file-type";
import { db } from "../db/database.js";
import { config } from "../config.js";
import { verifyPassword } from "../services/authService.js";
import { requireAdmin, requireTrustedOrigin, COOKIE_NAME, sessionCookieOptions, clearSessionCookie } from "../security/session.js";
import { loginLimiter, recoveryLimiter, setupLimiter, imageUploadLimiter, imageCleanupLimiter, categoryMutationLimiter, serviceMutationLimiter, enquiryMutationLimiter, orderMutationLimiter, notificationMutationLimiter } from "../middleware/rateLimiter.js";
import { uploadProductImages } from "../middleware/upload.js";
import { isSetupAuthorizationValid } from "../security/setupAuthorization.js";
import { retryPendingCloudinaryDeletions } from "../services/cloudinaryCleanup.js";
import { serviceService, validateServiceCreate, validateServiceUpdate, validateServiceId } from "../services/serviceService.js";
import { sendEmail } from "../services/notificationEmail.js";
import { renderNotificationEmail } from "../services/notificationTemplates.js";
import { enquiryService, validateEnquiryId, validateEnquiryListQuery, validateStatusUpdate, validateEnquiryNote } from "../services/enquiryService.js";
import {
  orderService,
  validateUuid,
  validateCreateOrder,
  validateUpdateOrder,
  validateOrderStatusUpdate,
  validateOrderNote,
  validateOrderListQuery,
  parseMoney,
} from "../services/orderService.js";
import {
  notificationService,
  validateNotificationListQuery,
} from "../services/notificationService.js";
import {
  normalizeActivityQuery,
  normalizeReportingQuery,
} from "../services/reportingService.js";

const router = express.Router();
const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

function validEmail(value) {
  return typeof value === "string" && value.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

router.get("/setup/status", async (_req, res) => {
  try {
    return res.json(await db.getSetupStatus());
  } catch {
    return res.status(503).json({ error: "Administrator setup status is temporarily unavailable." });
  }
});

router.post("/setup", requireTrustedOrigin, setupLimiter, async (req, res) => {
  let setupStatus;
  try {
    setupStatus = await db.getSetupStatus();
  } catch {
    return res.status(503).json({ error: "Administrator setup is temporarily unavailable." });
  }
  if (setupStatus.setupComplete) {
    return res.status(409).json({ setupComplete: true, error: "Administrator setup is already complete. Sign in instead." });
  }

  const { setupAuthorizationToken, email, password, confirmPassword } = req.body || {};
  if (!isSetupAuthorizationValid({
    submittedToken: setupAuthorizationToken,
    configuredToken: config.adminSetupToken,
    expiresAt: config.adminSetupTokenExpiresAt,
  })) {
    return res.status(403).json({ error: "The setup authorization is invalid or expired." });
  }
  if (!validEmail(email) || typeof password !== "string" || password.length < 12 || password.length > 128 || password !== confirmPassword) {
    return res.status(400).json({ error: "Enter a valid email and matching passwords between 12 and 128 characters." });
  }
  try {
    const admin = await db.createInitialAdmin({ email, password });
    await writeAuditSafely({ adminId: admin.id, adminEmail: admin.email, action: "ADMIN_INITIAL_SETUP", details: "First administrator account created" });
    return res.status(201).json({
      setupComplete: true,
      user: { email: admin.email, role: admin.role },
      message: "Administrator account created. You can view and save the emergency recovery key in Account Settings after signing in.",
    });
  } catch (error) {
    if (error.message?.includes("permanently locked") || error.message?.includes("already exists")) {
      return res.status(409).json({ setupComplete: true, error: "Administrator setup is already complete. Sign in instead." });
    }
    return res.status(503).json({ error: "Administrator setup could not be completed. No account was created; please try again." });
  }
});

function validateProduct(input, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Product information is invalid.";
  if (!partial || input.name !== undefined) {
    if (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 120) return "Product name must contain 1 to 120 characters.";
  }
  if (!partial || input.categoryId !== undefined) {
    if (typeof input.categoryId !== "string" || !input.categoryId.trim() || input.categoryId.length > 80) return "Choose a valid product category.";
  }
  if (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 10_000)) return "Description must be 10,000 characters or fewer.";
  if (input.specifications !== undefined) {
    if (!Array.isArray(input.specifications) || input.specifications.length > 50) return "Provide no more than 50 product specifications.";
    for (const spec of input.specifications) {
      if (!spec || typeof spec.label !== "string" || typeof spec.value !== "string" || spec.label.length > 120 || spec.value.length > 500) {
        return "Each specification needs a label and a value within the allowed length.";
      }
    }
  } else if (!partial) {
    input.specifications = [];
  }
  if (input.availability !== undefined && !["in_stock", "out_of_stock", "pending"].includes(input.availability)) return "Choose a valid availability status.";
  if (input.images !== undefined && (!Array.isArray(input.images) || input.images.length > 100 || input.images.some((item) => typeof item !== "string" || item.length > 2048))) {
    return "Product image references are invalid.";
  }
  return null;
}

function getCloudinary() {
  if (!config.cloudinaryUrl) return null;
  let url;
  try {
    url = new URL(config.cloudinaryUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "cloudinary:" || !url.hostname || !url.username || !url.password) return null;
  cloudinary.config({
    cloud_name: url.hostname,
    api_key: decodeURIComponent(url.username),
    api_secret: decodeURIComponent(url.password),
    secure: true,
    timeout: 120_000,
  });
  return cloudinary;
}

async function writeAuditSafely(event) {
  try {
    await db.logAudit(event);
  } catch (error) {
    console.error(`[audit:${event.action}] record could not be written (${error.name || "Error"})`);
  }
}

export async function runCloudinaryCleanup({ bypassBackoff = false } = {}) {
  const client = getCloudinary();
  if (!client) return { unavailable: true };
  return db.withCloudinaryCleanupLock(async () => retryPendingCloudinaryDeletions(db, client, { limit: 100, bypassBackoff }));
}

async function removeCloudinaryUploads(client, uploads, reservations) {
  const publicIds = [...new Set(uploads.map((item) => item.public_id).filter((id) => typeof id === "string" && id.length > 0))];
  let queuePersisted = true;
  try {
    await db.failCloudinaryImageUploadReservations(reservations, { uncertainUpload: true });
    if (publicIds.length) await db.queueCloudinaryImageDeletions(publicIds, { uncertainUpload: true });
  } catch (error) {
    queuePersisted = false;
    console.error(`[image-cleanup] uncertain upload recovery could not be persisted; provider deletion was skipped (${error?.name || "Error"})`);
  }
  if (!queuePersisted) return { attempted: 0, completedCount: 0, failedCount: publicIds.length || reservations.length, pendingCount: await db.countPendingCloudinaryImageDeletions().catch(() => null), queuePersistenceFailed: true };
  if (!publicIds.length && !reservations.length) return { attempted: 0, completedCount: 0, failedCount: 0, pendingCount: await db.countPendingCloudinaryImageDeletions() };
  try {
    const result = await db.withCloudinaryCleanupLock(() => retryPendingCloudinaryDeletions(db, client, { prioritize: [...new Set([...publicIds, ...reservations.map((item) => item.providerPublicId)])] }));
    if (result.skipped) return { ...result, attempted: 0, completedCount: 0, failedCount: publicIds.length || reservations.length, pendingCount: await db.countPendingCloudinaryImageDeletions() };
    return result;
  } catch {
    return { attempted: 0, completedCount: 0, failedCount: publicIds.length || reservations.length, pendingCount: await db.countPendingCloudinaryImageDeletions().catch(() => null) };
  }
}

router.post("/session", requireTrustedOrigin, loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!validEmail(email) || typeof password !== "string" || password.length > 128) {
      return res.status(401).json({ error: "Invalid email address or password." });
    }
    const admin = await db.getAdminByEmail(email);
    if (!admin || !verifyPassword(password, admin.salt, admin.passwordHash)) {
      return res.status(401).json({ error: "Invalid email address or password." });
    }
    const session = await db.createSession(admin.id);
    res.cookie(COOKIE_NAME, session.token, sessionCookieOptions());
    await writeAuditSafely({ adminId: admin.id, adminEmail: admin.email, action: "ADMIN_LOGIN", details: "Successful administrator sign-in" });
    return res.json({ authenticated: true, user: { email: admin.email, role: admin.role } });
  } catch {
    return res.status(503).json({ error: "Sign-in is temporarily unavailable. Please try again shortly." });
  }
});

router.get("/session", async (req, res) => {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return res.json({ authenticated: false });
  try {
    const session = await db.getSession(token);
    if (!session) {
      clearSessionCookie(res);
      return res.json({ authenticated: false });
    }
    return res.json({ authenticated: true, user: { email: session.adminEmail, role: session.role } });
  } catch {
    return res.status(503).json({ error: "Session status is temporarily unavailable." });
  }
});

router.delete("/session", requireTrustedOrigin, async (req, res) => {
  try {
    const token = req.cookies?.[COOKIE_NAME];
    if (token) await db.deleteSession(token);
    clearSessionCookie(res);
    return res.json({ success: true, message: "Signed out." });
  } catch {
    clearSessionCookie(res);
    return res.status(503).json({ error: "Sign-out could not be confirmed. Please close this browser session." });
  }
});

router.post("/password-reset/request", requireTrustedOrigin, recoveryLimiter, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!validEmail(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (!config.resendApiKey || !config.emailFrom || !config.publicOrigin) {
    return res.status(503).json({ error: "Password recovery is not enabled yet. No reset email was sent and no password was changed." });
  }

  const token = crypto.randomBytes(32).toString("base64url");
  try {
    const admin = await db.createPasswordResetToken(email, token, 30);
    if (admin) {
      const resetUrl = new URL("/admin/reset-password.html", config.publicOrigin);
      resetUrl.searchParams.set("token", token);
      const email = await sendEmail({
        recipient: admin.email,
        ...renderNotificationEmail("admin_password_reset", { resetUrl: resetUrl.toString() }),
      });
      if (!email.accepted) {
        await db.deletePasswordResetToken(token).catch(() => {});
        return res.status(503).json({ error: "The recovery email could not be sent. No password was changed; contact the business owner." });
      }
    }
    return res.status(202).json({ message: "If that address belongs to the administrator and the email provider accepts the request, reset instructions may be delivered. Inbox delivery is not confirmed. The password changes only after the one-time link is used." });
  } catch {
    await db.deletePasswordResetToken(token).catch(() => {});
    return res.status(503).json({ error: "Password recovery is temporarily unavailable. No password was changed." });
  }
});

router.post("/password-reset/complete", requireTrustedOrigin, recoveryLimiter, async (req, res) => {
  const { token, password, confirmPassword } = req.body || {};
  if (typeof token !== "string" || token.length < 32 || token.length > 256) return res.status(400).json({ error: "This reset link is invalid or has expired." });
  if (typeof password !== "string" || password.length < 12 || password.length > 128) return res.status(400).json({ error: "Use a password between 12 and 128 characters." });
  if (password !== confirmPassword) return res.status(400).json({ error: "The passwords do not match." });
  try {
    const updated = await db.consumePasswordReset(token, password);
    if (!updated) return res.status(400).json({ error: "This reset link is invalid, expired, or has already been used." });
    return res.json({ success: true, message: "Password updated. Sign in with your new password." });
  } catch (error) {
    if (error.message?.includes("password must")) return res.status(400).json({ error: error.message });
    return res.status(503).json({ error: "The password could not be updated. Please try again." });
  }
});

router.post("/recovery-key/reset", requireTrustedOrigin, recoveryLimiter, async (req, res) => {
  const { email, recoveryKey, password, confirmPassword } = req.body || {};
  if (!validEmail(email) || typeof recoveryKey !== "string" || typeof password !== "string" || password !== confirmPassword || password.length < 12 || password.length > 128) {
    return res.status(400).json({ error: "Enter your administrator email, recovery key, and matching new passwords between 12 and 128 characters." });
  }
  try {
    const result = await db.resetAdminPasswordWithRecoveryKey({ email, recoveryKey, password });
    if (!result) return res.status(401).json({ error: "The recovery details could not be verified. Check them and try again." });
    await writeAuditSafely({ adminEmail: result.email, action: "ADMIN_PASSWORD_RECOVERED", details: "Password reset with emergency recovery key; recovery key rotated" });
    clearSessionCookie(res);
    return res.json({
      success: true,
      recoveryKey: result.recoveryKey,
      message: "Password changed and all previous sessions signed out. Save your replacement recovery key now; you can also view it after signing in.",
    });
  } catch (error) {
    if (error.message?.includes("password must")) return res.status(400).json({ error: "Use a new password between 12 and 128 characters." });
    return res.status(503).json({ error: "Emergency password recovery is temporarily unavailable. No password change was confirmed." });
  }
});

router.get("/account", requireAdmin, async (req, res) => {
  try {
    const account = await db.getAdminById(req.adminId);
    if (!account) return res.status(401).json({ error: "Administrator account no longer exists." });
    return res.json({ email: account.email, role: account.role, recoveryKey: null });
  } catch {
    return res.status(503).json({ error: "Account details are temporarily unavailable." });
  }
});

router.post("/account/recovery-key/view", requireTrustedOrigin, requireAdmin, recoveryLimiter, async (req, res) => {
  const { currentPassword } = req.body || {};
  if (typeof currentPassword !== "string" || currentPassword.length > 128) {
    return res.status(400).json({ error: "Enter your current password to view the recovery key." });
  }
  try {
    const admin = await db.getAdminByEmail(req.adminEmail);
    if (!admin || !verifyPassword(currentPassword, admin.salt, admin.passwordHash)) {
      return res.status(401).json({ error: "Current password is incorrect." });
    }
    const recoveryKey = await db.getRecoveryKeyForAdmin(req.adminId);
    if (!recoveryKey) return res.status(503).json({ error: "The recovery key is unavailable. Rotate it after confirming your account settings." });
    return res.json({ recoveryKey, message: "Password verified. Keep this recovery key private." });
  } catch {
    return res.status(503).json({ error: "The recovery key could not be verified or retrieved." });
  }
});

router.post("/account/recovery-key/rotate", requireTrustedOrigin, requireAdmin, async (req, res) => {
  const { currentPassword } = req.body || {};
  if (typeof currentPassword !== "string" || currentPassword.length > 128) return res.status(400).json({ error: "Enter your current password to rotate the recovery key." });
  try {
    const recoveryKey = await db.rotateRecoveryKey(req.adminId, currentPassword);
    if (!recoveryKey) return res.status(401).json({ error: "Current password is incorrect." });
    await writeAuditSafely({ adminId: req.adminId, adminEmail: req.adminEmail, action: "ADMIN_RECOVERY_KEY_ROTATED" });
    return res.json({ recoveryKey, message: "Recovery key rotated. The previous key no longer works; save this new key privately." });
  } catch {
    return res.status(503).json({ error: "The recovery key could not be rotated." });
  }
});

router.patch("/account/email", requireTrustedOrigin, requireAdmin, async (req, res) => {
  const { email, currentPassword } = req.body || {};
  if (!validEmail(email) || typeof currentPassword !== "string") return res.status(400).json({ error: "A valid email and current password are required." });
  try {
    const account = await db.getAdminByEmail(req.adminEmail);
    if (!account || !verifyPassword(currentPassword, account.salt, account.passwordHash)) return res.status(401).json({ error: "Current password is incorrect." });
    const updated = await db.updateAdminEmail(req.adminId, email);
    if (!updated) return res.status(401).json({ error: "Administrator account no longer exists." });
    await writeAuditSafely({ adminId: req.adminId, adminEmail: updated.email, action: "ADMIN_EMAIL_CHANGED" });
    clearSessionCookie(res);
    return res.json({ success: true, message: "Email updated. Sign in again using the new address." });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "That email address is already used by an administrator." });
    return res.status(503).json({ error: "The email address could not be updated." });
  }
});

router.post("/account/password", requireTrustedOrigin, requireAdmin, async (req, res) => {
  const { currentPassword, password, confirmPassword } = req.body || {};
  if (typeof currentPassword !== "string" || typeof password !== "string" || password !== confirmPassword) {
    return res.status(400).json({ error: "Enter the current password and matching new passwords." });
  }
  try {
    const updated = await db.changeAdminPassword(req.adminId, currentPassword, password);
    if (!updated) return res.status(401).json({ error: "Current password is incorrect." });
    await writeAuditSafely({ adminId: req.adminId, adminEmail: req.adminEmail, action: "ADMIN_PASSWORD_CHANGED" });
    clearSessionCookie(res);
    return res.json({ success: true, message: "Password updated. Sign in again with the new password." });
  } catch (error) {
    if (error.message?.includes("password must")) return res.status(400).json({ error: error.message });
    return res.status(503).json({ error: "The password could not be updated." });
  }
});

router.get("/stats", requireAdmin, async (req, res) => {
  try {
    return res.json(await db.getStats());
  } catch {
    return res.status(503).json({ error: "Dashboard statistics are temporarily unavailable." });
  }
});

router.get("/dashboard/overview", requireAdmin, async (req, res) => {
  const parsed = normalizeReportingQuery(req.query, { includeGroupBy: false });
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const summary = await db.getDashboardOverview({
      startAt: parsed.startAt,
      endExclusive: parsed.endExclusive,
    });
    const orderStatuses = summary.orders.byStatus;
    summary.orders = {
      ...summary.orders,
      pending: orderStatuses.draft || 0,
      confirmed: orderStatuses.confirmed || 0,
      preparing: orderStatuses.preparing || 0,
      ready: orderStatuses.ready || 0,
      dispatched: orderStatuses.out_for_delivery || 0,
      delivered: orderStatuses.delivered || 0,
      cancelled: orderStatuses.cancelled || 0,
    };
    return res.json({
      reportingPeriod: parsed.period,
      summary,
    });
  } catch {
    return res.status(503).json({ error: "Dashboard overview is temporarily unavailable." });
  }
});

router.get("/dashboard/recent-activity", requireAdmin, async (req, res) => {
  const parsed = normalizeActivityQuery(req.query);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const result = await db.getRecentActivity(parsed);
    return res.json({
      activities: result.activities,
      pagination: {
        page: parsed.page,
        pageSize: parsed.pageSize,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / parsed.pageSize)),
      },
    });
  } catch {
    return res.status(503).json({ error: "Recent activity is temporarily unavailable." });
  }
});

router.get("/reports/orders", requireAdmin, async (req, res) => {
  const parsed = normalizeReportingQuery(req.query);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const result = await db.getOrderReport(parsed);
    const ordersByStatus = Object.fromEntries([
      "draft", "confirmed", "preparing", "ready", "out_for_delivery", "delivered", "cancelled",
    ].map((status) => [status, result.ordersByStatus[status] || 0]));
    const change = result.totalOrders - result.previousTotalOrders;
    return res.json({
      reportingPeriod: parsed.period,
      summary: {
        totalOrders: result.totalOrders,
        ordersByStatus,
        cancelledOrders: result.cancelledOrders,
        cancellationRate: result.cancellationRate,
        orderValueByCurrency: result.orderValueByCurrency,
      },
      trends: result.trends,
      comparison: {
        previousTotalOrders: result.previousTotalOrders,
        change,
        percentChange: result.previousTotalOrders === 0
          ? null
          : Number(((change / result.previousTotalOrders) * 100).toFixed(2)),
      },
    });
  } catch {
    return res.status(503).json({ error: "Order reports are temporarily unavailable." });
  }
});

router.get("/reports/enquiries", requireAdmin, async (req, res) => {
  const parsed = normalizeReportingQuery(req.query);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const result = await db.getEnquiryReport(parsed);
    const enquiriesByStatus = Object.fromEntries(
      ["new", "in_progress", "resolved", "closed"].map((status) => [status, result.enquiriesByStatus[status] || 0]),
    );
    const totalChange = result.totalEnquiries - result.previousTotalEnquiries;
    return res.json({
      reportingPeriod: parsed.period,
      summary: {
        totalEnquiries: result.totalEnquiries,
        enquiriesByStatus,
        resolvedInPeriod: result.resolvedInPeriod,
        averageResolutionMinutes: result.averageResolutionMinutes,
      },
      trends: result.trends,
      comparison: {
        previousTotalEnquiries: result.previousTotalEnquiries,
        totalChange,
        previousResolvedInPeriod: result.previousResolvedInPeriod,
        resolvedChange: result.resolvedInPeriod - result.previousResolvedInPeriod,
      },
    });
  } catch {
    return res.status(503).json({ error: "Enquiry reports are temporarily unavailable." });
  }
});

router.get("/reports/products", requireAdmin, async (req, res) => {
  const parsed = normalizeReportingQuery(req.query);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const result = await db.getProductReport(parsed);
    return res.json({
      reportingPeriod: parsed.period,
      summary: {
        totalProducts: result.totalProducts,
        availableProducts: result.availableProducts,
        unavailableProducts: result.unavailableProducts,
        productsByCategory: result.productsByCategory,
        topCategories: result.productsByCategory.filter((category) => category.productCount > 0).slice(0, 5),
      },
      trends: result.trends,
      comparison: null,
    });
  } catch {
    return res.status(503).json({ error: "Product reports are temporarily unavailable." });
  }
});

router.get("/reports/revenue", requireAdmin, async (req, res) => {
  const parsed = normalizeReportingQuery(req.query, { includeGroupBy: false });
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const result = await db.getRevenueReport(parsed);
    return res.json({
      reportingPeriod: parsed.period,
      summary: {
        totalOrders: result.totalOrders,
        cancelledOrders: result.cancelledOrders,
        orderValueByCurrency: result.orderValueByCurrency,
        confirmedRevenue: null,
        revenueAvailable: false,
        revenueLimitation: "Payment and settlement records are not implemented; order value is not confirmed revenue.",
      },
      comparison: {
        previousOrderValueByCurrency: result.previousOrderValueByCurrency,
      },
    });
  } catch {
    return res.status(503).json({ error: "Revenue reports are temporarily unavailable." });
  }
});

router.get("/reports/notifications", requireAdmin, async (req, res) => {
  const parsed = normalizeReportingQuery(req.query);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const result = await db.getNotificationReport(parsed);
    return res.json({
      reportingPeriod: parsed.period,
      summary: {
        total: result.total,
        sent: result.sent,
        pending: result.pending,
        processing: result.processing,
        failed: result.failed,
        successRate: result.successRate,
        byType: result.byType,
      },
      trends: result.trends,
      failureTrends: result.failureTrends,
      comparison: {
        previousTotal: result.previousTotal,
        previousSent: result.previousSent,
        previousFailed: result.previousFailed,
        totalChange: result.total - result.previousTotal,
        sentChange: result.sent - result.previousSent,
        failedChange: result.failed - result.previousFailed,
      },
    });
  } catch {
    return res.status(503).json({ error: "Notification reports are temporarily unavailable." });
  }
});

function validateCategory(input, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Category information is invalid.";
  if (!partial || input.label !== undefined) {
    if (typeof input.label !== "string" || !input.label.trim() || input.label.trim().length > 120) {
      return "Category label must contain 1 to 120 characters.";
    }
  }
  if (!partial || input.categoryGroup !== undefined) {
    if (typeof input.categoryGroup !== "string" || !input.categoryGroup.trim() || input.categoryGroup.trim().length > 80) {
      return "Category group must contain 1 to 80 characters.";
    }
  }
  return null;
}

router.get("/categories", requireAdmin, async (_req, res) => {
  try {
    return res.json(await db.getCategories());
  } catch {
    return res.status(503).json({ error: "Categories are temporarily unavailable." });
  }
});

router.post("/categories", requireTrustedOrigin, requireAdmin, categoryMutationLimiter, async (req, res) => {
  const input = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  if (Object.keys(input).some((key) => !["label", "categoryGroup"].includes(key))) {
    return res.status(400).json({ error: "Only category label and category group can be submitted." });
  }
  const validationError = validateCategory(input);
  if (validationError) return res.status(400).json({ error: validationError });

  try {
    const result = await db.createCategory({
      label: input.label,
      categoryGroup: input.categoryGroup,
    });
    if (result.conflict === "duplicate_label") {
      return res.status(409).json({ error: "A category with this label already exists.", category: result.category });
    }
    if (result.conflict) {
      return res.status(409).json({ error: "A category with this ID already exists." });
    }
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "CREATE_CATEGORY",
      details: `Created category: ${result.category.label} (${result.category.id})`,
    });
    return res.status(201).json(result.category);
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Category ID or sort order conflicts with an existing category." });
    }
    return res.status(503).json({ error: "The category could not be created." });
  }
});

router.patch("/categories/:id", requireTrustedOrigin, requireAdmin, categoryMutationLimiter, async (req, res) => {
  const categoryId = req.params.id;
  if (categoryId.length > 80) return res.status(400).json({ error: "Category ID is invalid." });
  const input = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  if (Object.keys(input).length === 0) {
    return res.status(400).json({ error: "Provide a category label or category group to update." });
  }
  if (Object.keys(input).some((key) => !["label", "categoryGroup"].includes(key))) {
    return res.status(400).json({ error: "Only category label and category group can be updated." });
  }
  const validationError = validateCategory(input, { partial: true });
  if (validationError) return res.status(400).json({ error: validationError });

  try {
    const result = await db.updateCategory(categoryId, input);
    if (result.notFound) return res.status(404).json({ error: "Category not found." });
    if (result.conflict === "duplicate_label") {
      return res.status(409).json({ error: "Another category already uses this label." });
    }
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "UPDATE_CATEGORY",
      details: `Updated category: ${result.category.label} (${result.category.id})`,
    });
    return res.json(result.category);
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "The category update conflicts with an existing category." });
    }
    return res.status(503).json({ error: "The category could not be updated." });
  }
});

router.delete("/categories/:id", requireTrustedOrigin, requireAdmin, categoryMutationLimiter, async (req, res) => {
  const categoryId = req.params.id;
  if (categoryId.length > 80) return res.status(400).json({ error: "Category ID is invalid." });

  try {
    const result = await db.deleteCategory(categoryId);
    if (result.notFound) return res.status(404).json({ error: "Category not found." });
    if (result.conflict === "category_in_use") {
      return res.status(409).json({
        error: `Category cannot be deleted because ${result.productCount} product(s) reference it.`,
        productCount: result.productCount,
        category: result.category,
      });
    }
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "DELETE_CATEGORY",
      details: `Deleted category: ${result.category.label} (${result.category.id})`,
    });
    return res.json({ success: true, deletedId: categoryId });
  } catch (error) {
    if (error.code === "23503") {
      return res.status(409).json({ error: "Category cannot be deleted because products reference it." });
    }
    return res.status(503).json({ error: "The category could not be deleted." });
  }
});

router.get("/services", requireAdmin, async (_req, res) => {
  try {
    return res.json(await serviceService.listAll());
  } catch {
    return res.status(503).json({ error: "Services are temporarily unavailable." });
  }
});

router.post("/services", requireTrustedOrigin, requireAdmin, serviceMutationLimiter, async (req, res) => {
  const input = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  if (Object.keys(input).some((key) => !["name", "slug", "summary", "description", "sortOrder", "active"].includes(key))) {
    return res.status(400).json({ error: "Only name, slug, summary, description, sortOrder, and active can be submitted." });
  }
  const validationError = validateServiceCreate(input);
  if (validationError) return res.status(400).json({ error: validationError });

  try {
    const result = await serviceService.create(input);
    if (result.conflict === "duplicate_slug") {
      return res.status(409).json({ error: "A service with this slug already exists." });
    }
    if (result.conflict) {
      return res.status(409).json({ error: "A service with this ID already exists." });
    }
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "CREATE_SERVICE",
      details: `Created service: ${result.service.name} (${result.service.id})`,
    });
    return res.status(201).json(result.service);
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "A service slug or ID conflicts with an existing service." });
    }
    return res.status(503).json({ error: "The service could not be created." });
  }
});

router.patch("/services/:id", requireTrustedOrigin, requireAdmin, serviceMutationLimiter, async (req, res) => {
  if (!validateServiceId(req.params.id)) {
    return res.status(404).json({ error: "Service not found." });
  }
  const input = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const validationError = validateServiceUpdate(input);
  if (validationError) {
    if (Object.keys(input).length === 0) return res.status(400).json({ error: validationError });
    return res.status(400).json({ error: validationError });
  }

  try {
    const result = await serviceService.update(req.params.id, input);
    if (result.notFound) return res.status(404).json({ error: "Service not found." });
    if (result.conflict === "duplicate_slug") {
      return res.status(409).json({ error: "Another service already uses this slug." });
    }
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "UPDATE_SERVICE",
      details: `Updated service: ${result.service.name} (${result.service.id})`,
    });
    return res.json(result.service);
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "The service update conflicts with an existing service." });
    }
    if (error.code === "23514") {
      return res.status(400).json({ error: "Service sort order must be a positive integer." });
    }
    return res.status(503).json({ error: "The service could not be updated." });
  }
});

router.delete("/services/:id", requireTrustedOrigin, requireAdmin, serviceMutationLimiter, async (req, res) => {
  if (!validateServiceId(req.params.id)) {
    return res.status(404).json({ error: "Service not found." });
  }
  try {
    const result = await serviceService.delete(req.params.id);
    if (result.notFound) return res.status(404).json({ error: "Service not found." });
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "DELETE_SERVICE",
      details: `Deleted service: ${result.service.name} (${result.service.id})`,
    });
    return res.json({ success: true, deletedId: req.params.id });
  } catch {
    return res.status(503).json({ error: "The service could not be deleted." });
  }
});

router.get("/orders", requireAdmin, async (req, res) => {
  const validationError = validateOrderListQuery(req.query);
  if (validationError) return res.status(400).json({ error: validationError });
  const page = Number.parseInt(String(req.query.page ?? "1"), 10);
  const limit = Number.parseInt(String(req.query.pageSize ?? req.query.limit ?? "100"), 10);
  try {
    const options = {
      page,
      limit,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      search: typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "",
      createdFrom: req.query.createdFrom,
      createdTo: req.query.createdTo,
    };
    const [orders, total] = await Promise.all([
      orderService.list(options),
      orderService.count(options),
    ]);
    res.setHeader("X-Total-Count", String(total));
    res.setHeader("X-Page", String(page));
    res.setHeader("X-Page-Size", String(limit));
    res.setHeader("X-Total-Pages", String(Math.max(1, Math.ceil(total / limit))));
    return res.json(orders);
  } catch {
    return res.status(503).json({ error: "Orders are temporarily unavailable." });
  }
});

router.get("/orders/:id", requireAdmin, async (req, res) => {
  if (!validateUuid(req.params.id)) return res.status(400).json({ error: "Order ID is invalid." });
  try {
    const order = await orderService.getById(req.params.id);
    return order ? res.json(order) : res.status(404).json({ error: "Order not found." });
  } catch {
    return res.status(503).json({ error: "Order details are temporarily unavailable." });
  }
});

router.post("/orders", requireTrustedOrigin, requireAdmin, orderMutationLimiter, async (req, res) => {
  const validationError = validateCreateOrder(req.body);
  if (validationError) return res.status(400).json({ error: validationError });
  const normalized = {
    ...req.body,
    additionalCostAmount: req.body.additionalCostAmount === undefined ? "0.00" : parseMoney(req.body.additionalCostAmount),
    currency: req.body.currency || "KES",
  };
  normalized.items = req.body.items.map((item) => ({
    ...item,
    unitPrice: parseMoney(item.unitPrice),
  }));
  try {
    const result = await orderService.create(normalized, req.adminId);
    if (result.invalidProduct) return res.status(400).json({ error: "One or more order items reference an unknown product." });
    if (result.invalidMoney) return res.status(400).json({ error: "One or more order amounts are invalid." });
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "CREATE_ORDER",
      details: `Created order ${result.order.orderNumber} (${result.order.id})`,
    });
    const createdOrder = await orderService.getById(result.order.id).catch(() => null);
    return res.status(201).json(createdOrder || result.order);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "The order or order reference conflicts with an existing record." });
    return res.status(503).json({ error: "The order could not be created." });
  }
});

router.patch("/orders/:id", requireTrustedOrigin, requireAdmin, orderMutationLimiter, async (req, res) => {
  if (!validateUuid(req.params.id)) return res.status(400).json({ error: "Order ID is invalid." });
  const validationError = validateUpdateOrder(req.body);
  if (validationError) return res.status(400).json({ error: validationError });
  const updates = { ...req.body };
  if (updates.additionalCostAmount !== undefined) updates.additionalCostAmount = parseMoney(updates.additionalCostAmount);
  try {
    const result = await orderService.update(req.params.id, updates);
    if (result.notFound) return res.status(404).json({ error: "Order not found." });
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "UPDATE_ORDER",
      details: `Updated order ${req.params.id}`,
    });
    const order = await orderService.getById(req.params.id);
    return res.json(order);
  } catch {
    return res.status(503).json({ error: "The order could not be updated." });
  }
});

router.post("/enquiries/:id/convert-to-order", requireTrustedOrigin, requireAdmin, orderMutationLimiter, async (req, res) => {
  if (!validateUuid(req.params.id)) return res.status(400).json({ error: "Enquiry ID is invalid." });
  const validationError = validateCreateOrder(req.body);
  if (validationError) return res.status(400).json({ error: validationError });
  const normalized = {
    ...req.body,
    additionalCostAmount: req.body.additionalCostAmount === undefined ? "0.00" : parseMoney(req.body.additionalCostAmount),
    currency: req.body.currency || "KES",
  };
  normalized.items = req.body.items.map((item) => ({
    ...item,
    unitPrice: parseMoney(item.unitPrice),
  }));
  try {
    const result = await orderService.convertFromEnquiry(req.params.id, normalized, req.adminId);
    if (result.notFound) return res.status(404).json({ error: "Enquiry not found." });
    if (result.duplicate) return res.status(409).json({ error: "This enquiry has already been converted to an order." });
    if (result.invalidProduct) return res.status(400).json({ error: "One or more order items reference an unknown product." });
    if (result.invalidMoney) return res.status(400).json({ error: "One or more order amounts are invalid." });
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "CONVERT_INQUIRY_TO_ORDER",
      details: `Converted enquiry ${req.params.id} to order ${result.order.orderNumber} (${result.order.id})`,
    });
    const convertedOrder = await orderService.getById(result.order.id).catch(() => null);
    return res.status(201).json(convertedOrder || result.order);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "This enquiry has already been converted to an order." });
    return res.status(503).json({ error: "The enquiry could not be converted to an order." });
  }
});

router.patch("/orders/:id/status", requireTrustedOrigin, requireAdmin, orderMutationLimiter, async (req, res) => {
  if (!validateUuid(req.params.id)) return res.status(400).json({ error: "Order ID is invalid." });
  const validationError = validateOrderStatusUpdate(req.body);
  if (validationError) return res.status(400).json({ error: validationError });
  try {
    const result = await orderService.updateStatus(req.params.id, req.body.status, String(req.body.reason || "").trim(), req.adminId);
    if (result.notFound) return res.status(404).json({ error: "Order not found." });
    if (result.invalidTransition) {
      return res.status(400).json({ error: `Order status cannot change from ${result.previousStatus || result.fromStatus} to ${result.status || result.toStatus}.` });
    }
    if (result.missingReason) return res.status(400).json({ error: "A reason is required when cancelling an order." });
    if (result.notChanged) {
      return res.json({ success: true, unchanged: true, id: req.params.id, status: result.status, order: result.order });
    }
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "UPDATE_ORDER_STATUS",
      details: `Updated order ${req.params.id}: ${result.previousStatus} to ${result.status}${req.body.reason ? `; reason: ${String(req.body.reason).trim()}` : ""}`,
    });
    return res.json({
      success: true,
      unchanged: false,
      id: req.params.id,
      previousStatus: result.previousStatus,
      status: result.status,
      order: result.order,
    });
  } catch {
    return res.status(503).json({ error: "Order status could not be updated." });
  }
});

router.get(["/orders/:id/history", "/orders/:id/status-history"], requireAdmin, async (req, res) => {
  if (!validateUuid(req.params.id)) return res.status(400).json({ error: "Order ID is invalid." });
  try {
    const order = await orderService.getById(req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found." });
    return res.json(await orderService.getHistory(req.params.id));
  } catch {
    return res.status(503).json({ error: "Order status history is temporarily unavailable." });
  }
});

router.post("/orders/:id/tracking-token", requireTrustedOrigin, requireAdmin, orderMutationLimiter, async (req, res) => {
  if (!validateUuid(req.params.id)) return res.status(400).json({ error: "Order ID is invalid." });
  if (req.body && (Array.isArray(req.body) || Object.keys(req.body).length > 0)) {
    return res.status(400).json({ error: "This endpoint does not accept a request body." });
  }
  try {
    const result = await orderService.issueTrackingToken(req.params.id);
    if (result.notFound) return res.status(404).json({ error: "Order not found." });
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "ISSUE_ORDER_TRACKING_TOKEN",
      details: `Issued or rotated tracking token for order ${req.params.id}; expires ${result.expiresAt}`,
    });
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Referrer-Policy", "no-referrer");
    return res.status(201).json({ trackingToken: result.trackingToken, expiresAt: result.expiresAt });
  } catch {
    return res.status(503).json({ error: "Order tracking access could not be issued." });
  }
});

router.post("/orders/:id/notes", requireTrustedOrigin, requireAdmin, orderMutationLimiter, async (req, res) => {
  if (!validateUuid(req.params.id)) return res.status(400).json({ error: "Order ID is invalid." });
  const validationError = validateOrderNote(req.body);
  if (validationError) return res.status(400).json({ error: validationError });
  try {
    const result = await orderService.addNote(req.params.id, req.body.note, req.adminId);
    if (result.notFound) return res.status(404).json({ error: "Order not found." });
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "ADD_ORDER_NOTE",
      details: `Added an internal note to order ${req.params.id}`,
    });
    return res.status(201).json(result.note);
  } catch {
    return res.status(503).json({ error: "Order note could not be created." });
  }
});

router.get("/orders/:id/notes", requireAdmin, async (req, res) => {
  if (!validateUuid(req.params.id)) return res.status(400).json({ error: "Order ID is invalid." });
  try {
    const order = await orderService.getById(req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found." });
    return res.json(await orderService.getNotes(req.params.id));
  } catch {
    return res.status(503).json({ error: "Order notes are temporarily unavailable." });
  }
});

router.get("/inquiries", requireAdmin, async (req, res) => {
  const validationError = validateEnquiryListQuery(req.query);
  if (validationError) return res.status(400).json({ error: validationError });
  const page = Number.parseInt(String(req.query.page ?? "1"), 10);
  const limit = Number.parseInt(String(req.query.pageSize ?? req.query.limit ?? "100"), 10);
  const status = typeof req.query.status === "string" && req.query.status.trim()
    ? req.query.status.trim()
    : undefined;
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
  try {
    const result = await enquiryService.list({ limit, page, status, search });
    const totalPages = Math.max(1, Math.ceil(result.total / limit));
    res.setHeader("X-Total-Count", String(result.total));
    res.setHeader("X-Page", String(page));
    res.setHeader("X-Page-Size", String(limit));
    res.setHeader("X-Total-Pages", String(totalPages));
    return res.json(result.enquiries);
  } catch {
    return res.status(503).json({ error: "Customer inquiries are temporarily unavailable." });
  }
});

router.get("/inquiries/:id", requireAdmin, async (req, res) => {
  if (!validateEnquiryId(req.params.id)) return res.status(400).json({ error: "Enquiry ID is invalid." });
  try {
    const enquiry = await enquiryService.getById(req.params.id);
    return enquiry
      ? res.json(enquiry)
      : res.status(404).json({ error: "Enquiry not found." });
  } catch {
    return res.status(503).json({ error: "Enquiry details are temporarily unavailable." });
  }
});

router.patch("/inquiries/:id/status", requireTrustedOrigin, requireAdmin, enquiryMutationLimiter, async (req, res) => {
  if (!validateEnquiryId(req.params.id)) return res.status(400).json({ error: "Enquiry ID is invalid." });
  const validationError = validateStatusUpdate(req.body);
  if (validationError) return res.status(400).json({ error: validationError });

  try {
    const result = await enquiryService.updateStatus({
      id: req.params.id,
      status: req.body.status,
      reason: req.body.reason,
      adminId: req.adminId,
    });
    if (result.notFound) return res.status(404).json({ error: "Enquiry not found." });
    if (result.invalidTransition) {
      return res.status(409).json({
        error: `Enquiry status cannot change from ${result.from} to ${result.to}.`,
      });
    }
    if (result.notChanged) {
      return res.json({ success: true, unchanged: true, id: req.params.id, status: result.status });
    }
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "UPDATE_INQUIRY_STATUS",
      details: `Updated enquiry ${req.params.id}: ${result.previousStatus} to ${result.status}`,
    });
    return res.json({ success: true, unchanged: false, id: req.params.id, previousStatus: result.previousStatus, status: result.status });
  } catch {
    return res.status(503).json({ error: "Enquiry status could not be updated." });
  }
});

router.get("/inquiries/:id/history", requireAdmin, async (req, res) => {
  if (!validateEnquiryId(req.params.id)) return res.status(400).json({ error: "Enquiry ID is invalid." });
  try {
    const result = await enquiryService.getHistory(req.params.id);
    return result.notFound
      ? res.status(404).json({ error: "Enquiry not found." })
      : res.json(result.history);
  } catch {
    return res.status(503).json({ error: "Enquiry status history is temporarily unavailable." });
  }
});

router.post("/inquiries/:id/notes", requireTrustedOrigin, requireAdmin, enquiryMutationLimiter, async (req, res) => {
  if (!validateEnquiryId(req.params.id)) return res.status(400).json({ error: "Enquiry ID is invalid." });
  const validationError = validateEnquiryNote(req.body);
  if (validationError) return res.status(400).json({ error: validationError });

  try {
    const result = await enquiryService.addNote(req.params.id, req.body.note, req.adminId);
    if (result.notFound) return res.status(404).json({ error: "Enquiry not found." });
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "ADD_INQUIRY_NOTE",
      details: `Added an internal note to enquiry ${req.params.id}`,
    });
    return res.status(201).json(result.note);
  } catch {
    return res.status(503).json({ error: "Enquiry note could not be created." });
  }
});

router.get("/inquiries/:id/notes", requireAdmin, async (req, res) => {
  if (!validateEnquiryId(req.params.id)) return res.status(400).json({ error: "Enquiry ID is invalid." });
  try {
    const result = await enquiryService.getNotes(req.params.id);
    return result.notFound
      ? res.status(404).json({ error: "Enquiry not found." })
      : res.json(result.notes);
  } catch {
    return res.status(503).json({ error: "Enquiry notes are temporarily unavailable." });
  }
});

router.get("/products", requireAdmin, async (req, res) => {
  const category = typeof req.query.category === "string" ? req.query.category.slice(0, 80) : undefined;
  const q = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : undefined;
  try {
    return res.json(await db.getProducts({ category, q }));
  } catch {
    return res.status(503).json({ error: "Products are temporarily unavailable." });
  }
});

router.get("/products/:id/images", requireAdmin, async (req, res) => {
  try {
    const images = await db.getProductImageAssets(req.params.id);
    if (!images) return res.status(404).json({ error: "Product not found." });
    return res.json(images);
  } catch {
    return res.status(503).json({ error: "Product images are temporarily unavailable." });
  }
});

router.get("/image-cleanup", requireAdmin, async (_req, res) => {
  try {
    return res.json({ ...(await db.getCloudinaryCleanupStatus()), configured: Boolean(getCloudinary()) });
  } catch {
    return res.status(503).json({ error: "Image cleanup status is temporarily unavailable." });
  }
});

router.post("/image-cleanup/retry", requireTrustedOrigin, requireAdmin, imageCleanupLimiter, async (_req, res) => {
  try {
    const result = await runCloudinaryCleanup({ bypassBackoff: true });
    if (result.unavailable) return res.status(503).json({ error: "Image storage is not configured; queued files remain safely recorded." });
    if (result.skipped) return res.json({ success: true, skipped: true, message: "Another cleanup worker is running. Pending records remain safely queued." });
    return res.json({ success: true, ...result, message: result.attempted
      ? (result.failedCount
        ? "Cleanup ran; some images remain queued for a later retry."
        : (result.deferredCount ? "Cleanup ran; uncertain uploads reported not found remain queued for scheduled retry." : "Cleanup attempts completed."))
      : (result.eligibleCount || result.pendingCount || result.activeReservations
        ? `No provider deletion completed. ${result.skippedReferenced} item(s) were still referenced, ${result.skippedReserved} remain reserved, ${result.eligibleCount} were eligible, ${result.pendingCount} deletion(s) remain queued, and ${result.activeReservations} upload reservation(s) remain active.`
        : "No images are waiting for cleanup.") });
  } catch {
    return res.status(503).json({ error: "Image cleanup could not run. Pending records remain queued." });
  }
});

router.post("/products", requireTrustedOrigin, requireAdmin, async (req, res) => {
  const input = { ...req.body };
  delete input.images;
  const validationError = validateProduct(input);
  if (validationError) return res.status(400).json({ error: validationError });
  try {
    const product = await db.createProduct({ ...input, images: [] });
    await writeAuditSafely({ adminId: req.adminId, adminEmail: req.adminEmail, action: "CREATE_PRODUCT", productId: product.id, details: `Created product: ${product.name}` });
    return res.status(201).json(product);
  } catch {
    return res.status(400).json({ error: "The product could not be created. Check its name and category." });
  }
});

router.patch("/products/:id", requireTrustedOrigin, requireAdmin, async (req, res) => {
  const allowed = new Set(["name", "categoryId", "description", "specifications", "availability"]);
  const updates = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  if (Object.keys(updates).length === 0 || Object.keys(updates).some((key) => !allowed.has(key))) return res.status(400).json({ error: "Only product details and availability can be updated here." });
  const validationError = validateProduct(updates, { partial: true });
  if (validationError) return res.status(400).json({ error: validationError });
  try {
    const product = await db.updateProduct(req.params.id, updates);
    if (!product) return res.status(404).json({ error: "Product not found." });
    await writeAuditSafely({ adminId: req.adminId, adminEmail: req.adminEmail, action: "UPDATE_PRODUCT", productId: product.id, details: `Updated product: ${product.name}` });
    return res.json(product);
  } catch {
    return res.status(400).json({ error: "The product could not be updated. Check its details and category." });
  }
});

router.delete("/products/:id", requireTrustedOrigin, requireAdmin, async (req, res) => {
  try {
    const product = await db.getProductById(req.params.id);
    if (!product) return res.status(404).json({ error: "Product not found." });
    const deleted = await db.deleteProductAndQueueImageCleanup(product.id);
    if (!deleted) return res.status(404).json({ error: "Product not found." });
    await writeAuditSafely({ adminId: req.adminId, adminEmail: req.adminEmail, action: "DELETE_PRODUCT", productId: product.id, details: `Deleted product: ${product.name}` });
    let imageCleanupPending = deleted.queuedImageCount > 0;
    try {
      const cloudinaryClient = getCloudinary();
      if (cloudinaryClient) await runCloudinaryCleanup();
      imageCleanupPending = (await db.countPendingCloudinaryImageDeletions()) > 0;
    } catch {
      imageCleanupPending = true;
    }
    return res.json({ success: true, deletedId: product.id, name: product.name, imageCleanupPending });
  } catch {
    return res.status(503).json({ error: "The product could not be deleted." });
  }
});

router.post("/products/:id/images", requireTrustedOrigin, requireAdmin, imageUploadLimiter, async (req, res, next) => {
  const cloudinaryClient = getCloudinary();
  if (!cloudinaryClient) return res.status(503).json({ error: "Product image uploads are not enabled. No images were stored." });
  try {
    if (!await db.getProductById(req.params.id)) return res.status(404).json({ error: "Product not found." });
    if (await db.countPendingCloudinaryImageDeletions()) await runCloudinaryCleanup();
  } catch {
    return res.status(503).json({ error: "Product data or image cleanup status is temporarily unavailable." });
  }
  uploadProductImages.array("photos", config.uploadMaxFiles)(req, res, async (error) => {
    if (error) {
      await Promise.allSettled((req.files || []).map((file) => fs.unlink(file.path)));
      return res.status(400).json({ error: "Image upload rejected. Choose up to 10 supported images, each no larger than 10 MB." });
    }
    next();
  });
}, async (req, res) => {
  const client = getCloudinary();
  if (!client) return res.status(503).json({ error: "Image storage is unavailable." });
  const files = req.files || [];
  if (files.length === 0) return res.status(400).json({ error: "Select at least one image." });
  const uploaded = [];
  let reservations = [];
  let renewalTimer;
  try {
    for (const file of files) {
      const detected = await fileTypeFromFile(file.path);
      if (!detected || !allowedImageTypes.has(detected.mime)) {
        return res.status(400).json({ error: "One or more files are not valid JPEG, PNG, WebP, or AVIF images. No images were uploaded or attached." });
      }
    }

    const reservationToken = crypto.randomUUID();
    const uploadPlans = files.map((file) => ({ file, publicId: `daspar/products/${crypto.randomUUID()}`, reservationToken }));
    reservations = uploadPlans.map((plan) => ({ providerPublicId: plan.publicId, reservationToken }));
    try {
      if (!await db.reserveCloudinaryImageUploads(req.params.id, reservations)) return res.status(503).json({ error: "Image upload could not reserve safe cleanup tracking; no images were uploaded." });
    } catch {
      return res.status(503).json({ error: "Image upload was not attempted because cleanup tracking is unavailable." });
    }
    renewalTimer = setInterval(() => {
      db.renewCloudinaryImageUploadReservations(reservations.map((item) => item.providerPublicId), reservationToken)
        .then((renewed) => { if (renewed !== reservations.length) console.error("[image-cleanup] an image upload reservation could not be renewed"); })
        .catch(() => console.error("[image-cleanup] an image upload reservation could not be renewed"));
    }, 60_000);
    renewalTimer.unref();

    for (const plan of uploadPlans) {
      const result = await client.uploader.upload(plan.file.path, {
        public_id: plan.publicId, resource_type: "image", unique_filename: false, overwrite: false,
      });
      if (result.public_id !== plan.publicId) {
        if (typeof result.public_id === "string" && result.public_id.length > 0) {
          uploaded.push({ public_id: result.public_id, secure_url: result.secure_url, format: result.format });
        }
        throw new Error("The image provider returned an unexpected asset identifier.");
      }
      uploaded.push({ public_id: result.public_id, secure_url: result.secure_url, format: result.format });
    }
    const assets = uploaded.map((item) => ({ assetUrl: item.secure_url, providerPublicId: item.public_id }));
    const product = req.query.replace === "true"
      ? await db.replaceProductImages(req.params.id, assets, { reservationToken })
      : await db.addProductImages(req.params.id, assets, { reservationToken });
    if (!product) {
      const cleanup = await removeCloudinaryUploads(client, uploaded, reservations);
      return res.status(404).json({ error: (cleanup.failedCount || cleanup.deferredCount || cleanup.queuePersistenceFailed)
        ? "Product not found. No images were attached; some temporary provider files may need cleanup."
        : "Product not found. Uploaded images were removed." });
    }
    const cleanup = await runCloudinaryCleanup().catch(() => ({ pendingCount: 1, failedCount: 1 }));
    await writeAuditSafely({ adminId: req.adminId, adminEmail: req.adminEmail, action: "UPLOAD_IMAGES", productId: product.id, details: `Uploaded ${uploaded.length} validated product image(s)` });
    return res.json({ success: true, product, uploadedImages: uploaded.map((item) => item.secure_url), cleanupPending: Number(cleanup.pendingCount || 0) > 0 });
  } catch {
    const cleanup = await removeCloudinaryUploads(client, uploaded, reservations);
    return res.status(503).json({ error: (cleanup.failedCount || cleanup.deferredCount || cleanup.queuePersistenceFailed)
      ? "The images could not be saved. No images were attached to the product; some temporary provider files may need cleanup."
      : "The images could not be saved. Any incomplete upload was removed." });
  } finally {
    if (renewalTimer) clearInterval(renewalTimer);
    await Promise.allSettled(files.map((file) => fs.unlink(file.path)));
  }
});

router.delete("/products/:id/images", requireTrustedOrigin, requireAdmin, imageCleanupLimiter, async (req, res) => {
  const assetUrl = typeof req.body?.assetUrl === "string" ? req.body.assetUrl : "";
  if (!assetUrl || assetUrl.length > 2048) return res.status(400).json({ error: "Choose a valid product image to remove." });
  try {
    const product = await db.removeProductImage(req.params.id, assetUrl);
    if (!product) return res.status(404).json({ error: "Product not found." });
    let cleanup = { pendingCount: await db.countPendingCloudinaryImageDeletions() };
    const client = getCloudinary();
    if (client) cleanup = await runCloudinaryCleanup();
    await writeAuditSafely({ adminId: req.adminId, adminEmail: req.adminEmail, action: "REMOVE_PRODUCT_IMAGE", productId: product.id, details: "Removed a product image" });
    return res.json({ success: true, product, cleanupPending: cleanup.pendingCount > 0 });
  } catch {
    return res.status(503).json({ error: "The image could not be removed. Product records were preserved." });
  }
});

router.get("/audit-logs", requireAdmin, async (req, res) => {
  try {
    return res.json(await db.getAuditLogs());
  } catch {
    return res.status(503).json({ error: "Audit history is temporarily unavailable." });
  }
});

router.get("/notifications/stats", requireAdmin, async (_req, res) => {
  try {
    return res.json(await notificationService.getStats());
  } catch {
    return res.status(503).json({ error: "Notification statistics are temporarily unavailable." });
  }
});

router.get("/notifications", requireAdmin, async (req, res) => {
  const validationError = validateNotificationListQuery(req.query);
  if (validationError) return res.status(400).json({ error: validationError });
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.pageSize ?? req.query.limit ?? 100);
  const options = {
    page,
    limit,
    status: req.query.status,
    type: req.query.type,
    recipient: req.query.recipient,
    createdFrom: req.query.createdFrom,
    createdTo: req.query.createdTo,
  };
  try {
    const result = await notificationService.list(options);
    res.setHeader("X-Total-Count", String(result.total));
    res.setHeader("X-Page", String(page));
    res.setHeader("X-Page-Size", String(limit));
    res.setHeader("X-Total-Pages", String(Math.max(1, Math.ceil(result.total / limit))));
    return res.json(result.notifications);
  } catch {
    return res.status(503).json({ error: "Notifications are temporarily unavailable." });
  }
});

router.get("/notifications/:id", requireAdmin, async (req, res) => {
  if (!notificationService.validateId(req.params.id)) return res.status(400).json({ error: "Notification ID is invalid." });
  try {
    const notification = await notificationService.getById(req.params.id);
    return notification ? res.json(notification) : res.status(404).json({ error: "Notification not found." });
  } catch {
    return res.status(503).json({ error: "Notification details are temporarily unavailable." });
  }
});

router.post("/notifications/:id/retry", requireTrustedOrigin, requireAdmin, notificationMutationLimiter, async (req, res) => {
  if (!notificationService.validateId(req.params.id)) return res.status(400).json({ error: "Notification ID is invalid." });
  if (req.body && (Array.isArray(req.body) || Object.keys(req.body).length > 0)) {
    return res.status(400).json({ error: "This endpoint does not accept a request body." });
  }
  try {
    const result = await notificationService.retry(req.params.id);
    if (result.notFound) return res.status(404).json({ error: "Notification not found." });
    if (result.ineligible) return res.status(409).json({ error: "This notification cannot be retried." });
    await writeAuditSafely({
      adminId: req.adminId,
      adminEmail: req.adminEmail,
      action: "RETRY_NOTIFICATION",
      details: `Queued notification ${req.params.id} for manual retry ${result.manualRetryCount} of 3`,
    });
    return res.status(202).json({ success: true, queued: true });
  } catch {
    return res.status(503).json({ error: "The notification could not be queued for retry." });
  }
});

export default router;
