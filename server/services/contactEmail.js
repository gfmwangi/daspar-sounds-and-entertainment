import { Resend } from "resend";
import { config } from "../config.js";

function providerDetails(error) {
  const details = { name: typeof error?.name === "string" ? error.name : "ResendError" };
  if (Number.isInteger(error?.statusCode)) details.statusCode = error.statusCode;
  if (typeof error?.code === "string" && /^[a-z0-9_-]{1,64}$/i.test(error.code)) details.code = error.code;
  return details;
}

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

  try {
    const ResendClient = options.ResendClient || Resend;
    const resend = new ResendClient(apiKey);
    const { data, error } = await resend.emails.send({
      from: sender,
      to: [recipient],
      replyTo: inquiry.email,
      subject: `Website inquiry: ${inquiry.subject}`,
      text: `Name: ${inquiry.name}\nEmail: ${inquiry.email}\nSubject: ${inquiry.subject}\n\n${inquiry.message}`,
    });
    if (error) return { accepted: false, reason: "provider", details: providerDetails(error) };
    if (!data?.id) return { accepted: false, reason: "provider_no_acceptance" };
    return { accepted: true };
  } catch (error) {
    return { accepted: false, reason: "provider_exception", details: providerDetails(error) };
  }
}
