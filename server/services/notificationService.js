import { db } from "../db/database.js";
import { validateUuid } from "./orderService.js";

export const NOTIFICATION_STATUSES = ["pending", "processing", "sent", "failed"];
export const NOTIFICATION_TYPES = [
  "enquiry_received_admin",
  "enquiry_received_customer",
  "enquiry_status_changed",
  "order_created_admin",
  "order_created_customer",
  "order_status_changed",
];

function validIsoTimestamp(value) {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

export function validateNotificationListQuery(query = {}) {
  const allowed = new Set(["page", "pageSize", "limit", "status", "type", "recipient", "createdFrom", "createdTo"]);
  if (Object.keys(query).some((key) => !allowed.has(key))) return "Unsupported notification filter.";
  const page = Number(query.page ?? 1);
  const limit = Number(query.pageSize ?? query.limit ?? 100);
  if (!Number.isInteger(page) || page < 1 || page > 10000) return "Page must be an integer from 1 to 10000.";
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return "Page size must be an integer from 1 to 200.";
  if (query.status !== undefined && !NOTIFICATION_STATUSES.includes(query.status)) return "Choose a valid notification status.";
  if (query.type !== undefined && !NOTIFICATION_TYPES.includes(query.type)) return "Choose a valid notification type.";
  if (query.recipient !== undefined && (typeof query.recipient !== "string" || query.recipient.length > 254)) {
    return "Recipient filter must be 254 characters or fewer.";
  }
  for (const key of ["createdFrom", "createdTo"]) {
    if (query[key] !== undefined && (query[key].length > 40 || !validIsoTimestamp(query[key]))) {
      return `${key} must be a valid ISO-8601 timestamp.`;
    }
  }
  if (query.createdFrom && query.createdTo && Date.parse(query.createdFrom) > Date.parse(query.createdTo)) {
    return "createdFrom must be earlier than or equal to createdTo.";
  }
  return null;
}

export function maskNotificationRecipient(value) {
  const email = String(value || "");
  const separator = email.lastIndexOf("@");
  if (separator <= 0 || separator === email.length - 1) return "***";
  return `${email.slice(0, 1)}***@${email.slice(separator + 1)}`;
}

function maskRecord(record) {
  if (!record) return null;
  const allowedFields = [
    "id",
    "eventType",
    "status",
    "attemptCount",
    "maxAttempts",
    "manualRetryCount",
    "nextAttemptAt",
    "sentAt",
    "lastErrorCode",
    "providerMessageId",
    "createdAt",
    "updatedAt",
  ];
  return {
    ...Object.fromEntries(allowedFields.filter((field) => record[field] !== undefined).map((field) => [field, record[field]])),
    recipient: maskNotificationRecipient(record.recipient),
  };
}

export const notificationService = {
  async list(options) {
    const result = await db.getNotifications(options);
    return { notifications: result.notifications.map(maskRecord), total: result.total };
  },
  async getById(id) {
    return maskRecord(await db.getNotificationById(id));
  },
  getStats: () => db.getNotificationStats(),
  retry: (id) => db.retryNotification(id),
  validateId: validateUuid,
};
