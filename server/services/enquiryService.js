import { db } from "../db/database.js";

export const ENQUIRY_STATUSES = ["new", "in_progress", "resolved", "closed"];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateEnquiryId(id) {
  return typeof id === "string" && UUID_PATTERN.test(id);
}

export function validateEnquiryStatus(status) {
  return typeof status === "string" && ENQUIRY_STATUSES.includes(status);
}

export function validateEnquiryListQuery(query = {}) {
  const page = Number.parseInt(String(query.page ?? "1"), 10);
  const requestedLimit = query.pageSize ?? query.limit ?? "100";
  const limit = Number.parseInt(String(requestedLimit), 10);
  const status = typeof query.status === "string" && query.status.trim() ? query.status.trim() : undefined;
  const search = typeof query.search === "string" ? query.search.trim().slice(0, 100) : "";

  if (!Number.isInteger(page) || page < 1 || page > 10000) {
    return "Page must be an integer from 1 to 10000.";
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    return "Page size must be an integer from 1 to 200.";
  }
  if (status !== undefined && !validateEnquiryStatus(status)) {
    return "Choose a valid enquiry status.";
  }
  return null;
}

export function validateStatusUpdate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Enquiry status information is invalid.";
  if (Object.keys(input).some((key) => !["status", "reason"].includes(key))) {
    return "Only status and reason can be submitted.";
  }
  if (!validateEnquiryStatus(input.status)) {
    return "Choose a valid enquiry status.";
  }
  if (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.trim().length > 2000)) {
    return "Status change reason must be 2000 characters or fewer.";
  }
  return null;
}

export function validateEnquiryNote(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Enquiry note information is invalid.";
  if (Object.keys(input).some((key) => key !== "note")) {
    return "Only note can be submitted.";
  }
  if (typeof input.note !== "string" || !input.note.trim() || input.note.trim().length > 10000) {
    return "Enquiry note must contain 1 to 10000 characters.";
  }
  return null;
}

export function isAllowedEnquiryTransition(previousStatus, nextStatus) {
  if (previousStatus === nextStatus) return true;
  if (previousStatus === "closed") return nextStatus === "in_progress" || nextStatus === "resolved";
  if (previousStatus === "resolved") return nextStatus === "in_progress" || nextStatus === "closed";
  if (previousStatus === "in_progress") return nextStatus === "resolved" || nextStatus === "closed";
  if (previousStatus === "new") return ["in_progress", "resolved", "closed"].includes(nextStatus);
  return false;
}

export const enquiryService = {
  list: async ({ limit, page, status, search }) => {
    const enquiries = await db.getContactInquiries({ limit, page, status, search });
    const total = await db.countContactInquiries({ status, search });
    return { enquiries, total };
  },
  getById: (id) => db.getContactInquiryById(id),
  updateStatus: async ({ id, status, reason, adminId }) => {
    const enquiry = await db.getContactInquiryById(id);
    if (!enquiry) return { notFound: true };
    if (!isAllowedEnquiryTransition(enquiry.status, status)) {
      return { invalidTransition: true, from: enquiry.status, to: status };
    }
    const result = await db.updateContactInquiryStatus(id, status, String(reason || "").trim(), adminId);
    if (result.invalidTransition) {
      return { invalidTransition: true, from: result.previousStatus, to: result.status };
    }
    return result;
  },
  getHistory: async (id) => {
    const enquiry = await db.getContactInquiryById(id);
    if (!enquiry) return { notFound: true };
    return { history: await db.getContactInquiryHistory(id) };
  },
  addNote: (id, note, adminId) => db.addContactInquiryNote(id, note.trim(), adminId),
  getNotes: async (id) => {
    const enquiry = await db.getContactInquiryById(id);
    if (!enquiry) return { notFound: true };
    return { notes: await db.getContactInquiryNotes(id) };
  },
};
