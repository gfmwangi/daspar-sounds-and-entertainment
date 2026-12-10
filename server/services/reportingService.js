const REPORT_PERIOD_DAYS = { "7d": 7, "30d": 30, "90d": 90, "365d": 365 };
const GROUP_BY = ["day", "week", "month", "year"];
const ACTIVITY_TYPES = [
  "order_created",
  "order_status_changed",
  "order_updated",
  "enquiry_received",
  "enquiry_status_changed",
  "product_created",
  "product_updated",
  "product_deleted",
  "product_images_changed",
  "category_created",
  "category_updated",
  "category_deleted",
  "service_created",
  "service_updated",
  "service_deleted",
  "notification_failed",
  "notification_retry_requested",
];
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PERIOD_DAYS = 5 * 366;

function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function dateOnly(timestamp) {
  return timestamp.toISOString().slice(0, 10);
}

export function normalizeReportingQuery(query = {}, { includeGroupBy = true } = {}) {
  const allowed = new Set(["startDate", "endDate", "period", ...(includeGroupBy ? ["groupBy"] : [])]);
  if (Object.keys(query).some((key) => !allowed.has(key))) return { error: "Unsupported reporting filter." };
  if (query.startDate !== undefined && !isCalendarDate(query.startDate)) {
    return { error: "startDate must be a valid YYYY-MM-DD date." };
  }
  if (query.endDate !== undefined && !isCalendarDate(query.endDate)) {
    return { error: "endDate must be a valid YYYY-MM-DD date." };
  }
  if (query.period !== undefined && !Object.hasOwn(REPORT_PERIOD_DAYS, query.period)) {
    return { error: "period must be one of 7d, 30d, 90d, or 365d." };
  }
  if (query.period && (query.startDate || query.endDate)) {
    return { error: "Use period or explicit startDate/endDate filters, not both." };
  }
  if (includeGroupBy && query.groupBy !== undefined && !GROUP_BY.includes(query.groupBy)) {
    return { error: "groupBy must be day, week, month, or year." };
  }

  const today = new Date();
  const todayStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const defaultDays = REPORT_PERIOD_DAYS[query.period || "30d"];
  const endDateMs = query.endDate
    ? Date.parse(`${query.endDate}T00:00:00.000Z`)
    : query.startDate
      ? Date.parse(`${query.startDate}T00:00:00.000Z`) + (defaultDays - 1) * DAY_MS
      : todayStart;
  const startDateMs = query.startDate
    ? Date.parse(`${query.startDate}T00:00:00.000Z`)
    : endDateMs - (defaultDays - 1) * DAY_MS;
  const durationDays = Math.floor((endDateMs - startDateMs) / DAY_MS) + 1;
  if (startDateMs > endDateMs) return { error: "startDate must be earlier than or equal to endDate." };
  if (durationDays > MAX_PERIOD_DAYS) return { error: "Reporting periods cannot exceed five years." };

  const startAtMs = startDateMs;
  const endExclusiveMs = endDateMs + DAY_MS;
  const previousDurationMs = endExclusiveMs - startAtMs;
  const startAt = new Date(startAtMs);
  const endExclusive = new Date(endExclusiveMs);
  const groupBy = includeGroupBy ? query.groupBy || "day" : undefined;
  return {
    period: {
      startDate: dateOnly(startAt),
      endDate: dateOnly(new Date(endDateMs)),
      timezone: "UTC",
      startInclusive: true,
      endInclusive: true,
      ...(groupBy ? { groupBy } : {}),
    },
    startAt: startAt.toISOString(),
    endExclusive: endExclusive.toISOString(),
    previousStartAt: new Date(startAtMs - previousDurationMs).toISOString(),
    previousEndExclusive: startAt.toISOString(),
    ...(groupBy ? { groupBy } : {}),
  };
}

export function normalizeActivityQuery(query = {}) {
  const allowed = new Set(["page", "pageSize", "type"]);
  if (Object.keys(query).some((key) => !allowed.has(key))) return { error: "Unsupported activity filter." };
  const page = query.page === undefined ? 1 : Number(query.page);
  const pageSize = query.pageSize === undefined ? 50 : Number(query.pageSize);
  if (!Number.isInteger(page) || page < 1 || page > 10000) return { error: "page must be an integer from 1 to 10000." };
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) return { error: "pageSize must be an integer from 1 to 100." };
  if (query.type !== undefined && !ACTIVITY_TYPES.includes(query.type)) {
    return { error: "type is not a supported activity type." };
  }
  return { page, pageSize, type: query.type };
}

export { ACTIVITY_TYPES, GROUP_BY };
