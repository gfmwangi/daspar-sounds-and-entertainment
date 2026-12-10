import { config } from "../config.js";
import { sendEmail } from "./notificationEmail.js";
import { renderNotificationEmail } from "./notificationTemplates.js";

export async function sendContactInquiryEmail(inquiry, options = {}) {
  const apiKey = options.apiKey ?? config.resendApiKey;
  const sender = options.sender ?? config.emailFrom;
  const recipient = options.recipient ?? config.contactRecipientEmail;
  const missingConfiguration = [];
  if (!apiKey) missingConfiguration.push("RESEND_API_KEY");
  if (!sender) missingConfiguration.push("EMAIL_FROM");
  if (!recipient) missingConfiguration.push("CONTACT_RECIPIENT_EMAIL");
  if (missingConfiguration.length) {
    return { accepted: false, reason: "configuration", missingConfiguration };
  }

  const template = renderNotificationEmail("enquiry_received_admin", inquiry);
  const result = await sendEmail({
    recipient,
    replyTo: inquiry.email,
    ...template,
  }, { apiKey, sender, ResendClient: options.ResendClient });
  if (result.accepted) return { accepted: true };
  if (result.errorCode === "provider_no_acceptance") return { accepted: false, reason: "provider_no_acceptance" };
  return {
    accepted: false,
    reason: "provider",
    details: result.details || { code: result.errorCode },
  };
}
