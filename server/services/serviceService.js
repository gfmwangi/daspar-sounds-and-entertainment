import { db } from "../db/database.js";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function validateServiceCreate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Service information is invalid.";
  if (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 120) {
    return "Service name must contain 1 to 120 characters.";
  }
  if (typeof input.slug !== "string" || input.slug.length > 160 || !SLUG_PATTERN.test(input.slug)) {
    return "Service slug must contain 1 to 160 lowercase letters, numbers, and hyphen separators.";
  }
  if (input.summary !== undefined && (typeof input.summary !== "string" || input.summary.length > 500)) {
    return "Service summary must be 500 characters or fewer.";
  }
  if (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 10_000)) {
    return "Service description must be 10,000 characters or fewer.";
  }
  if (!Number.isInteger(input.sortOrder) || input.sortOrder < 1) {
    return "Service sort order must be a positive integer.";
  }
  if (input.active !== undefined && typeof input.active !== "boolean") {
    return "Service active status must be a boolean.";
  }
  return null;
}

export function validateServiceUpdate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Service information is invalid.";
  if (Object.keys(input).length === 0) return "Provide at least one service field to update.";
  if (Object.keys(input).some((key) => !["name", "slug", "summary", "description", "sortOrder", "active"].includes(key))) {
    return "Only name, slug, summary, description, sortOrder, and active can be updated.";
  }
  if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 120)) {
    return "Service name must contain 1 to 120 characters.";
  }
  if (input.slug !== undefined && (typeof input.slug !== "string" || input.slug.length > 160 || !SLUG_PATTERN.test(input.slug))) {
    return "Service slug must contain 1 to 160 lowercase letters, numbers, and hyphen separators.";
  }
  if (input.summary !== undefined && (typeof input.summary !== "string" || input.summary.length > 500)) {
    return "Service summary must be 500 characters or fewer.";
  }
  if (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 10_000)) {
    return "Service description must be 10,000 characters or fewer.";
  }
  if (input.sortOrder !== undefined && (!Number.isInteger(input.sortOrder) || input.sortOrder < 1)) {
    return "Service sort order must be a positive integer.";
  }
  if (input.active !== undefined && typeof input.active !== "boolean") {
    return "Service active status must be a boolean.";
  }
  return null;
}

export function validateServiceId(id) {
  return typeof id === "string"
    && id.length <= 160
    && /^[a-z0-9]+(?:-[a-z0-9]+)*(?:-[0-9]+)?$/.test(id);
}

export const serviceService = {
  listActive: async () => (await db.getActiveServices()).map(({ id, name, slug, summary, description, sortOrder }) =>
    ({ id, name, slug, summary, description, sortOrder })),
  listAll: () => db.getAllServices(),
  getActiveById: async (id) => {
    const service = await db.getActiveServiceById(id);
    if (!service) return null;
    const { id: serviceId, name, slug, summary, description, sortOrder } = service;
    return { id: serviceId, name, slug, summary, description, sortOrder };
  },
  getById: (id) => db.getServiceById(id),
  create: (input) => db.createService({
    name: input.name,
    slug: input.slug,
    summary: input.summary || "",
    description: input.description || "",
    sortOrder: input.sortOrder,
    active: input.active === undefined ? true : input.active,
  }),
  update: (id, updates) => db.updateService(id, updates),
  delete: (id) => db.deleteService(id),
};
