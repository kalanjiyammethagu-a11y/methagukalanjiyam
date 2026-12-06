export type LifecycleOrderStatus =
  | "pending"
  | "confirmed"
  | "packed"
  | "dispatched"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "cancelled"
  | "return_requested"
  | "returned"
  | "refunded";

export type LifecyclePaymentStatus =
  | "pending"
  | "authorized"
  | "paid"
  | "failed"
  | "partially_refunded"
  | "refunded";

const ORDER_TRANSITIONS: Record<LifecycleOrderStatus, readonly LifecycleOrderStatus[]> = {
  pending: ["pending", "confirmed", "cancelled"],
  confirmed: ["confirmed", "packed", "dispatched", "cancelled", "refunded"],
  packed: ["packed", "dispatched", "cancelled", "refunded"],
  dispatched: ["dispatched", "in_transit", "out_for_delivery", "delivered", "returned"],
  in_transit: ["in_transit", "out_for_delivery", "delivered", "returned"],
  out_for_delivery: ["out_for_delivery", "delivered", "returned"],
  delivered: ["delivered", "return_requested", "returned", "refunded"],
  cancelled: ["cancelled", "refunded"],
  return_requested: ["return_requested", "returned", "refunded"],
  returned: ["returned", "refunded"],
  refunded: ["refunded"],
};

const PAYMENT_TRANSITIONS: Record<LifecyclePaymentStatus, readonly LifecyclePaymentStatus[]> = {
  pending: ["pending", "authorized", "paid", "failed"],
  authorized: ["authorized", "paid", "failed", "refunded"],
  paid: ["paid", "partially_refunded", "refunded"],
  failed: ["failed", "pending", "authorized", "paid"],
  partially_refunded: ["partially_refunded", "refunded"],
  refunded: ["refunded"],
};

export function canTransitionOrderStatus(from: string, to: string): boolean {
  const fromNorm = from as LifecycleOrderStatus;
  const toNorm = to as LifecycleOrderStatus;
  const allowed = ORDER_TRANSITIONS[fromNorm];
  if (!allowed) return false;
  return allowed.includes(toNorm);
}

export function canTransitionPaymentStatus(from: string, to: string): boolean {
  const fromNorm = from as LifecyclePaymentStatus;
  const toNorm = to as LifecyclePaymentStatus;
  const allowed = PAYMENT_TRANSITIONS[fromNorm];
  if (!allowed) return false;
  return allowed.includes(toNorm);
}

export function canCustomerCancelOrder(status: string, shipmentStatus?: string | null): boolean {
  if (status !== "pending" && status !== "confirmed" && status !== "packed") {
    return false;
  }
  const ship = (shipmentStatus || "").trim();
  if (
    ship === "Shipped" ||
    ship === "In Transit" ||
    ship === "Out for Delivery" ||
    ship === "Delivered" ||
    ship === "Returned"
  ) {
    return false;
  }
  return true;
}

export function canRetryOrderPayment(status: string, paymentStatus: string): boolean {
  if (status !== "pending") return false;
  return paymentStatus === "pending" || paymentStatus === "failed";
}
