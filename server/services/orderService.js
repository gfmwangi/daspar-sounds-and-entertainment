import { db } from "../db/database.js";
import crypto from "node:crypto";
import { ORDER_STATUSES, isAllowedOrderTransition } from "../domain/orderStatus.js";

export { ORDER_STATUSES, isAllowedOrderTransition };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export function validateUuid(id) {
  return typeof id === "string" && UUID_PATTERN.test(id);
}

export function parseMoney(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const text = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0 || amount > 9999999999.99) return null;
  return amount.toFixed(2);
}

function validateCustomer(customer) {
  if (!customer || typeof customer !== "object" || Array.isArray(customer)) return "Customer information is required.";
  if (Object.keys(customer).some((key) => !["name", "email", "phone"].includes(key))) {
    return "Only customer name, email, and phone can be submitted.";
  }
  if (typeof customer.name !== "string" || !customer.name.trim() || customer.name.trim().length > 120) {
    return "Customer name must contain 1 to 120 characters.";
  }
  if (customer.email !== undefined && customer.email !== null && customer.email !== "") {
    if (typeof customer.email !== "string" || customer.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.trim())) {
      return "Customer email is invalid.";
    }
  }
  if (typeof customer.phone !== "string" || !customer.phone.trim() || customer.phone.trim().length > 30) {
    return "Customer phone must contain 1 to 30 characters.";
  }
  return null;
}

function validateDelivery(delivery) {
  if (delivery === undefined) return null;
  if (!delivery || typeof delivery !== "object" || Array.isArray(delivery)) return "Delivery information is invalid.";
  if (Object.keys(delivery).some((key) => !["location", "address", "notes"].includes(key))) {
    return "Only delivery location, address, and notes can be submitted.";
  }
  if (delivery.location !== undefined && (typeof delivery.location !== "string" || delivery.location.length > 255)) {
    return "Delivery location must be 255 characters or fewer.";
  }
  if (delivery.address !== undefined && (typeof delivery.address !== "string" || delivery.address.length > 500)) {
    return "Delivery address must be 500 characters or fewer.";
  }
  if (delivery.notes !== undefined && (typeof delivery.notes !== "string" || delivery.notes.length > 5000)) {
    return "Delivery notes must be 5000 characters or fewer.";
  }
  return null;
}

export function validateCreateOrder(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Order information is invalid.";
  if (Object.keys(input).some((key) => !["customer", "items", "delivery", "additionalCostAmount", "currency", "sourceEnquiryId"].includes(key))) {
    return "Unknown order fields were submitted.";
  }
  const customerError = validateCustomer(input.customer);
  if (customerError) return customerError;
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100) {
    return "An order must contain between 1 and 100 items.";
  }
  for (const item of input.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return "Order item information is invalid.";
    if (Object.keys(item).some((key) => !["productId", "quantity", "unitPrice"].includes(key))) {
      return "Only productId, quantity, and unitPrice can be submitted for an order item.";
    }
    if (typeof item.productId !== "string" || !validateUuid(item.productId)) {
      return "Each order item requires a valid product ID.";
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 9999) {
      return "Item quantities must be positive integers no greater than 9999.";
    }
    if (parseMoney(item.unitPrice) === null) {
      return "Item unit prices must be valid non-negative monetary amounts.";
    }
  }
  const deliveryError = validateDelivery(input.delivery);
  if (deliveryError) return deliveryError;
  const additional = input.additionalCostAmount === undefined ? "0.00" : parseMoney(input.additionalCostAmount);
  if (additional === null) return "Additional cost must be a valid non-negative monetary amount.";
  const currency = input.currency === undefined ? "KES" : input.currency;
  if (typeof currency !== "string" || !CURRENCY_PATTERN.test(currency)) {
    return "Currency must be a three-letter uppercase code.";
  }
  if (input.sourceEnquiryId !== undefined && !validateUuid(input.sourceEnquiryId)) {
    return "Source enquiry ID is invalid.";
  }
  return null;
}

export function validateUpdateOrder(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Order information is invalid.";
  const allowed = [
    "customer", "customerName", "customerEmail", "customerPhone",
    "delivery", "deliveryLocation", "deliveryAddress", "deliveryNotes",
    "currency", "additionalCostAmount",
  ];
  if (Object.keys(input).length === 0) return "Provide at least one order field to update.";
  if (Object.keys(input).some((key) => !allowed.includes(key))) {
    return "Only customer, delivery, currency, and additional cost fields can be updated.";
  }
  if (input.customer !== undefined) {
    if (!input.customer || typeof input.customer !== "object" || Array.isArray(input.customer)) {
      return "Customer information is invalid.";
    }
    if (Object.keys(input.customer).some((key) => !["name", "email", "phone"].includes(key))) {
      return "Only customer name, email, and phone can be submitted.";
    }
    if (input.customer.name !== undefined && (typeof input.customer.name !== "string" || !input.customer.name.trim() || input.customer.name.length > 120)) {
      return "Customer name must contain 1 to 120 characters.";
    }
    if (input.customer.email !== undefined && input.customer.email !== null && input.customer.email !== "" &&
      (typeof input.customer.email !== "string" || input.customer.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customer.email.trim()))) {
      return "Customer email is invalid.";
    }
    if (input.customer.phone !== undefined && (typeof input.customer.phone !== "string" || !input.customer.phone.trim() || input.customer.phone.length > 30)) {
      return "Customer phone must contain 1 to 30 characters.";
    }
  }
  if (input.customerName !== undefined && (typeof input.customerName !== "string" || !input.customerName.trim() || input.customerName.length > 120)) {
    return "Customer name must contain 1 to 120 characters.";
  }
  if (input.customerEmail !== undefined && input.customerEmail !== null && input.customerEmail !== "" &&
      (typeof input.customerEmail !== "string" || input.customerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customerEmail.trim()))) {
    return "Customer email is invalid.";
  }
  if (input.customerPhone !== undefined && (typeof input.customerPhone !== "string" || !input.customerPhone.trim() || input.customerPhone.length > 30)) {
    return "Customer phone must contain 1 to 30 characters.";
  }
  if (input.delivery !== undefined) {
    const deliveryError = validateDelivery(input.delivery);
    if (deliveryError) return deliveryError;
  }
  if (input.deliveryLocation !== undefined && (typeof input.deliveryLocation !== "string" || input.deliveryLocation.length > 255)) {
    return "Delivery location must be 255 characters or fewer.";
  }
  if (input.deliveryAddress !== undefined && (typeof input.deliveryAddress !== "string" || input.deliveryAddress.length > 500)) {
    return "Delivery address must be 500 characters or fewer.";
  }
  if (input.deliveryNotes !== undefined && (typeof input.deliveryNotes !== "string" || input.deliveryNotes.length > 5000)) {
    return "Delivery notes must be 5000 characters or fewer.";
  }
  if (input.currency !== undefined && (typeof input.currency !== "string" || !CURRENCY_PATTERN.test(input.currency))) {
    return "Currency must be a three-letter uppercase code.";
  }
  if (input.additionalCostAmount !== undefined && parseMoney(input.additionalCostAmount) === null) {
    return "Additional cost must be a valid non-negative monetary amount.";
  }
  return null;
}

export function validateOrderStatusUpdate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Order status information is invalid.";
  if (Object.keys(input).some((key) => !["status", "reason"].includes(key))) {
    return "Only status and reason can be submitted.";
  }
  if (typeof input.status !== "string" || !ORDER_STATUSES.includes(input.status)) {
    return "Choose a valid order status.";
  }
  if (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.length > 2000)) {
    return "Status change reason must be 2000 characters or fewer.";
  }
  if (input.status === "cancelled" && (typeof input.reason !== "string" || !input.reason.trim())) {
    return "A reason is required when cancelling an order.";
  }
  return null;
}

export function validateOrderNote(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Order note information is invalid.";
  if (Object.keys(input).some((key) => key !== "note")) return "Only note can be submitted.";
  if (typeof input.note !== "string" || !input.note.trim() || input.note.trim().length > 10000) {
    return "Order note must contain 1 to 10000 characters.";
  }
  return null;
}

export function validateOrderListQuery(query = {}) {
  const page = Number.parseInt(String(query.page ?? "1"), 10);
  const limit = Number.parseInt(String(query.pageSize ?? query.limit ?? "100"), 10);
  if (!Number.isInteger(page) || page < 1 || page > 10000) return "Page must be an integer from 1 to 10000.";
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return "Page size must be an integer from 1 to 200.";
  if (query.status !== undefined && !ORDER_STATUSES.includes(query.status)) return "Choose a valid order status.";
  if (query.search !== undefined && (typeof query.search !== "string" || query.search.trim().length > 100)) return "Search text must be 100 characters or fewer.";
  if (query.createdFrom !== undefined && (!Number.isFinite(Date.parse(query.createdFrom)) || String(query.createdFrom).length > 40)) return "Created-from date is invalid.";
  if (query.createdTo !== undefined && (!Number.isFinite(Date.parse(query.createdTo)) || String(query.createdTo).length > 40)) return "Created-to date is invalid.";
  return null;
}

async function issueOrderTrackingToken(id) {
  const trackingToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(trackingToken).digest("hex");
  const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
  const saved = await db.setOrderTrackingToken(id, tokenHash, expiresAt);
  return saved ? { trackingToken, expiresAt } : { notFound: true };
}

async function getOrderTracking(trackingToken) {
  if (typeof trackingToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(trackingToken)) return null;
  const tokenHash = crypto.createHash("sha256").update(trackingToken).digest("hex");
  return db.getOrderTrackingByTokenHash(tokenHash);
}

export const orderService = {
  create: (input, adminId) => db.createOrder(input, adminId),
  convertFromEnquiry: (enquiryId, input, adminId) => db.convertEnquiryToOrder(enquiryId, input, adminId),
  list: (options) => db.getOrders(options),
  count: (options) => db.countOrders(options),
  getById: (id) => db.getOrderById(id),
  update: (id, input) => db.updateOrder(id, input),
  updateStatus: (id, status, reason, adminId) => db.updateOrderStatus(id, status, reason, adminId),
  getHistory: (id) => db.getOrderHistory(id),
  issueTrackingToken: issueOrderTrackingToken,
  getTracking: getOrderTracking,
  addNote: (id, note, adminId) => db.addOrderNote(id, note, adminId),
  getNotes: (id) => db.getOrderNotes(id),
};
