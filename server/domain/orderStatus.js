export const ORDER_STATUSES = [
  "draft",
  "confirmed",
  "preparing",
  "ready",
  "out_for_delivery",
  "delivered",
  "cancelled",
];

const ORDER_STATUS_TRANSITIONS = {
  draft: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["out_for_delivery", "delivered", "cancelled"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};

export function isAllowedOrderTransition(fromStatus, toStatus) {
  return fromStatus === toStatus || ORDER_STATUS_TRANSITIONS[fromStatus]?.includes(toStatus) === true;
}
