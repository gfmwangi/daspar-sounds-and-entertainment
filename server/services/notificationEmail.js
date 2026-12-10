import { Resend } from "resend";
import { config } from "../config.js";

function safeErrorCode(error) {
  if (typeof error?.code === "string" && /^[a-z0-9_-]{1,64}$/i.test(error.code)) return error.code.toLowerCase();
  if (Number.isInteger(error?.statusCode)) return `provider_${error.statusCode}`;
  return "provider_error";
}

function safeErrorDetails(error) {
  const details = {};
  if (typeof error?.name === "string" && /^[a-z0-9_-]{1,64}$/i.test(error.name)) details.name = error.name;
  if (Number.isInteger(error?.statusCode)) details.statusCode = error.statusCode;
  if (typeof error?.code === "string" && /^[a-z0-9_-]{1,64}$/i.test(error.code)) details.code = error.code;
  return details;
}

export async function sendEmail(message, options = {}) {
  const apiKey = options.apiKey ?? config.resendApiKey;
  const sender = options.sender ?? config.emailFrom;
  if (!apiKey || !sender) return { accepted: false, errorCode: "email_not_configured" };

  try {
    const ResendClient = options.ResendClient || Resend;
    const resend = new ResendClient(apiKey);
    const { data, error } = await resend.emails.send({
      from: sender,
      to: [message.recipient],
      subject: message.subject,
      text: message.text,
      html: message.html,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    });
    if (error) return { accepted: false, errorCode: safeErrorCode(error), details: safeErrorDetails(error) };
    if (!data?.id) return { accepted: false, errorCode: "provider_no_acceptance" };
    return { accepted: true, providerMessageId: data.id };
  } catch (error) {
    return { accepted: false, errorCode: safeErrorCode(error), details: safeErrorDetails(error) };
  }
}
