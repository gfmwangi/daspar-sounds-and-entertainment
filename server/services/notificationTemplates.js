const BRAND = "DASPAR Sounds & Entertainment";
const STATUS_LABELS = {
  new: "new",
  in_progress: "in progress",
  resolved: "resolved",
  closed: "closed",
  draft: "draft",
  confirmed: "confirmed",
  preparing: "preparing",
  ready: "ready for collection or delivery",
  out_for_delivery: "out for delivery",
  delivered: "delivered",
  cancelled: "cancelled",
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function makeEmail(subject, heading, lines) {
  const text = `${BRAND}\n\n${heading}\n\n${lines.join("\n")}\n\nThis is an automated message from DASPAR Sounds & Entertainment.`;
  const htmlLines = lines.map((line) => `<p style="margin:0 0 12px">${escapeHtml(line)}</p>`).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f4;font-family:Arial,sans-serif;color:#202124"><div style="max-width:600px;margin:24px auto;background:#fff;padding:28px;border-radius:8px"><p style="margin:0 0 24px;font-weight:bold;color:#174ea6">${escapeHtml(BRAND)}</p><h1 style="font-size:22px">${escapeHtml(heading)}</h1>${htmlLines}<hr style="border:0;border-top:1px solid #ddd;margin:24px 0"><p style="color:#666;font-size:12px">Automated message from ${escapeHtml(BRAND)}.</p></div></body></html>`;
  return { subject, text, html };
}

function statusText(status) {
  return STATUS_LABELS[status] || "updated";
}

function itemsText(items = []) {
  return items.map(({ productName, quantity }) => `${quantity} × ${productName}`).join("\n");
}

export function renderNotificationEmail(eventType, payload = {}) {
  switch (eventType) {
    case "enquiry_received_admin":
      return makeEmail(`Website inquiry: ${String(payload.subject || "").replace(/[\r\n]/g, " ").slice(0, 160)}`, "A new inquiry was received", [
        `Name: ${payload.name}`,
        `Email: ${payload.email}`,
        `Subject: ${payload.subject}`,
        "",
        String(payload.message || ""),
      ]);
    case "enquiry_received_customer":
      return makeEmail("We received your inquiry", "Thank you for contacting DASPAR", [
        `Hello ${payload.name},`,
        `We received your message about "${payload.subject}". Our team will review it.`,
      ]);
    case "enquiry_status_changed":
      return makeEmail("An update to your DASPAR inquiry", "Your inquiry was updated", [
        `Hello ${payload.name},`,
        `The inquiry "${payload.subject}" is now ${statusText(payload.status)}.`,
      ]);
    case "order_created_admin":
      return makeEmail("New order recorded", "A new order was recorded", [
        `Order: ${payload.orderNumber}`,
        `Customer: ${payload.customerName}`,
        ...(payload.items?.length ? ["Items:", itemsText(payload.items)] : []),
      ]);
    case "order_created_customer":
      return makeEmail("Your DASPAR order was recorded", "We recorded your order", [
        `Hello ${payload.customerName},`,
        `Your order reference is ${payload.orderNumber}. Its current status is ${statusText(payload.status || "draft")}.`,
        ...(payload.items?.length ? ["Items:", itemsText(payload.items)] : []),
      ]);
    case "order_status_changed":
      return makeEmail("An update to your DASPAR order", "Your order status was updated", [
        `Hello ${payload.customerName},`,
        `Order ${payload.orderNumber} is now ${statusText(payload.status)}.`,
      ]);
    case "admin_password_reset":
      return makeEmail("Reset your DASPAR administrator password", "Password reset requested", [
        `A password reset was requested for the DASPAR administrator account. Use this one-time link within 30 minutes: ${payload.resetUrl}`,
        "If you did not request this reset, ignore this message. Your password has not changed.",
      ]);
    default:
      throw new Error(`Unsupported notification event type: ${eventType}`);
  }
}
