import express from "express";
import { db } from "../db/database.js";
import { contactLimiter, orderTrackingLimiter } from "../middleware/rateLimiter.js";
import { requireTrustedOrigin } from "../security/session.js";
import { sendContactInquiryEmail } from "../services/contactEmail.js";
import { serviceService, validateServiceId } from "../services/serviceService.js";
import { orderService } from "../services/orderService.js";

const router = express.Router();

router.get("/products", async (req, res) => {
  const category = typeof req.query.category === "string" ? req.query.category.slice(0, 80) : undefined;
  const q = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : undefined;
  try {
    return res.json(await db.getProducts({ category, q }));
  } catch {
    return res.status(503).json({ error: "The product catalogue is temporarily unavailable." });
  }
});

router.get("/products/:id", async (req, res) => {
  try {
    const product = await db.getProductById(req.params.id);
    return product ? res.json(product) : res.status(404).json({ error: "Product not found." });
  } catch {
    return res.status(503).json({ error: "Product details are temporarily unavailable." });
  }
});

router.get("/categories", async (req, res) => {
  try {
    return res.json(await db.getCategories());
  } catch {
    return res.status(503).json({ error: "Product categories are temporarily unavailable." });
  }
});

router.get("/services", async (_req, res) => {
  try {
    return res.json(await serviceService.listActive());
  } catch {
    return res.status(503).json({ error: "Services are temporarily unavailable." });
  }
});

router.get("/services/:id", async (req, res) => {
  if (!validateServiceId(req.params.id)) {
    return res.status(404).json({ error: "Service not found." });
  }
  try {
    const service = await serviceService.getActiveById(req.params.id);
    return service ? res.json(service) : res.status(404).json({ error: "Service not found." });
  } catch {
    return res.status(503).json({ error: "Service details are temporarily unavailable." });
  }
});

router.get("/orders/track/:trackingToken", orderTrackingLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Referrer-Policy", "no-referrer");
  try {
    const order = await orderService.getTracking(req.params.trackingToken);
    return order ? res.json(order) : res.status(404).json({ error: "Tracking information was not found or has expired." });
  } catch {
    return res.status(503).json({ error: "Order tracking is temporarily unavailable." });
  }
});

function validateContactInquiry(req, res, next) {
  const { name, email, subject, message } = req.body || {};
  const clean = {
    name: typeof name === "string" ? name.trim() : "",
    email: typeof email === "string" ? email.trim() : "",
    subject: typeof subject === "string" ? subject.trim() : "",
    message: typeof message === "string" ? message.trim() : "",
  };
  if (!clean.name || clean.name.length > 120) return res.status(400).json({ error: "Enter a name of 1 to 120 characters." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.email) || clean.email.length > 254) return res.status(400).json({ error: "Enter a valid email address." });
  if (!clean.subject || clean.subject.length > 160) return res.status(400).json({ error: "Enter a subject of 1 to 160 characters." });
  if (!clean.message || clean.message.length > 10_000) return res.status(400).json({ error: "Enter a message of 1 to 10,000 characters." });
  req.contactInquiry = clean;
  return next();
}

router.post("/contact-inquiries", requireTrustedOrigin, validateContactInquiry, contactLimiter, async (req, res) => {
  const clean = req.contactInquiry;
  try {
    await db.addContactInquiry(clean);
    const emailResult = await sendContactInquiryEmail(clean);
    if (!emailResult.accepted) {
      if (emailResult.reason === "configuration") {
        console.error("[Contact] Resend is not configured for inquiry notifications.", { missing: emailResult.missingConfiguration });
      } else {
        console.error("[Contact] Resend did not accept an inquiry notification.", { reason: emailResult.reason, ...emailResult.details });
      }
      return res.status(503).json({ error: "Sorry, we couldn't send your inquiry. Please try again or contact DASPAR by phone or WhatsApp." });
    }
    return res.status(201).json({ success: true, message: "Thank you. DASPAR's email service accepted your inquiry for sending." });
  } catch {
    return res.status(503).json({ error: "Your inquiry could not be saved. Please contact DASPAR by WhatsApp or phone instead." });
  }
});

export default router;
