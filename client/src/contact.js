import { apiFetch } from "./api.js";

const form = document.querySelector("#contact-form");
if (form) {
  const status = document.querySelector("#form-status");
  const fields = [
    { input: form.elements.name, error: document.querySelector("#name-error"), label: "Full name" },
    { input: form.elements.email, error: document.querySelector("#email-error"), label: "Email address" },
    { input: form.elements.subject, error: document.querySelector("#subject-error"), label: "Subject" },
    { input: form.elements.message, error: document.querySelector("#message-error"), label: "Message" },
  ];
  const submitButton = form.querySelector('button[type="submit"]');
  let submitting = false;

  function validate(field) {
    const value = field.input.value.trim();
    let message = "";
    if (!value) message = `${field.label} is required.`;
    else if (field.input.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) message = "Enter a valid email address.";
    field.error.textContent = message;
    field.input.setAttribute("aria-invalid", String(Boolean(message)));
    return !message;
  }

  fields.forEach(({ input, error }) => {
    input.addEventListener("input", () => {
      if (error.textContent) {
        const field = fields.find((candidate) => candidate.input === input);
        validate(field);
      }
    });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    status.textContent = "";
    const invalidFields = fields.filter((field) => !validate(field));
    if (invalidFields.length) {
      status.textContent = "Please correct the highlighted fields.";
      invalidFields[0].input.focus();
      return;
    }

    const formData = new FormData(form);
    const inquiry = {
      name: String(formData.get("name") || "").trim(),
      email: String(formData.get("email") || "").trim(),
      subject: String(formData.get("subject") || "").trim(),
      message: String(formData.get("message") || "").trim(),
    };

    status.textContent = "Submitting your inquiry...";
    status.style.color = "var(--color-primary, #0369a1)";
    submitting = true;
    if (submitButton) submitButton.disabled = true;

    try {
      const response = await apiFetch("/api/contact-inquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inquiry),
        cache: "no-store",
      });
      const isJson = /application\/json/i.test(response.headers.get("content-type") || "");
      const result = isJson ? await response.json().catch(() => ({})) : {};
      if (!response.ok || result.success !== true) {
        const message = response.status === 429 && Number.isFinite(result.retryAfter)
          ? `${result.message || "Too many contact submissions."} Please try again in about ${Math.max(1, Math.ceil(result.retryAfter / 60))} minute(s).`
          : result.message || result.error || "Sorry, we couldn't send your inquiry. Please try again or contact DASPAR by phone or WhatsApp.";
        status.textContent = message;
        status.style.color = "#dc2626";
        return;
      }

      status.textContent = result.message || "Thank you. DASPAR's email service accepted your inquiry for sending.";
      status.style.color = "#15803d";
      form.reset();
    } catch {
      status.textContent = "Sorry, we couldn't confirm that your inquiry was sent. Please try again or contact DASPAR by phone or WhatsApp.";
      status.style.color = "#dc2626";
    } finally {
      submitting = false;
      if (submitButton) submitButton.disabled = false;
    }
  });
}
