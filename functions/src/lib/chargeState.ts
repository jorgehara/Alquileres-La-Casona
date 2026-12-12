import type { ChargeStatus } from "../types.js";

type OpenChargeStatus = Extract<
  ChargeStatus,
  "pending" | "overdue" | "in_review"
>;

export type DerivedDelinquencyBucket =
  | "current"
  | "overdue"
  | "delinquent"
  | "in_review"
  | "closed"
  | "pre_contract";

export type DerivedChargeState = {
  bucket: DerivedDelinquencyBucket;
  statusLabel:
    | "pending"
    | "overdue"
    | "delinquent"
    | "in_review"
    | "paid"
    | "cancelled";
  overdueDays: number;
  isOpen: boolean;
  isOverdue: boolean;
  isDelinquent: boolean;
  isPreContract: boolean;
};

export function canGenerateChargeForPeriod(
  contractStartDate: unknown,
  period: string,
) {
  const contractStartPeriod = resolveContractStartPeriod(contractStartDate);
  if (!contractStartPeriod) {
    return true;
  }

  return period >= contractStartPeriod;
}

export function resolveContractStartPeriod(contractStartDate: unknown) {
  const value = String(contractStartDate ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return "";
  }

  return `${match[1]}-${match[2]}`;
}

export function deriveChargeState(input: {
  status: unknown;
  dueDate: unknown;
  overdueDays?: unknown;
  morosoAfterDays: number;
  contractStartDate?: unknown;
  period?: unknown;
  today?: Date;
}): DerivedChargeState {
  const status = String(input.status ?? "pending").trim() as
    | ChargeStatus
    | string;
  const isPreContract = isChargeBeforeContractStart(
    input.period,
    input.contractStartDate,
  );
  if (status === "paid") {
    return buildClosedState("paid");
  }
  if (status === "cancelled") {
    return buildClosedState("cancelled");
  }
  if (status === "in_review") {
    return {
      bucket: isPreContract ? "pre_contract" : "in_review",
      statusLabel: "in_review",
      overdueDays: 0,
      isOpen: true,
      isOverdue: false,
      isDelinquent: false,
      isPreContract,
    };
  }

  if (isPreContract) {
    return {
      bucket: "pre_contract",
      statusLabel: "pending",
      overdueDays: 0,
      isOpen: true,
      isOverdue: false,
      isDelinquent: false,
      isPreContract: true,
    };
  }

  const overdueDays = resolveOverdueDays(
    input.dueDate,
    input.overdueDays,
    input.today,
  );
  if (overdueDays <= 0) {
    return {
      bucket: "current",
      statusLabel: "pending",
      overdueDays: 0,
      isOpen: true,
      isOverdue: false,
      isDelinquent: false,
      isPreContract: false,
    };
  }

  const isDelinquent =
    overdueDays >= Math.max(1, Math.trunc(input.morosoAfterDays || 0));
  return {
    bucket: isDelinquent ? "delinquent" : "overdue",
    statusLabel: isDelinquent ? "delinquent" : "overdue",
    overdueDays,
    isOpen: true,
    isOverdue: true,
    isDelinquent,
    isPreContract: false,
  };
}

export function resolvePersistedOpenChargeStatus(input: {
  currentStatus: string;
  dueDate: unknown;
  overdueDays?: unknown;
  morosoAfterDays: number;
  contractStartDate?: unknown;
  period?: unknown;
  today?: Date;
}): OpenChargeStatus {
  if (input.currentStatus === "in_review") {
    return "in_review";
  }

  const derived = deriveChargeState({
    status: input.currentStatus,
    dueDate: input.dueDate,
    overdueDays: input.overdueDays,
    morosoAfterDays: input.morosoAfterDays,
    contractStartDate: input.contractStartDate,
    period: input.period,
    today: input.today,
  });
  return derived.isOverdue ? "overdue" : "pending";
}

export function resolvePaidChargeTotals(input: {
  subtotal: number;
  amountConfirmed: number;
  paidAt: string;
  dueDate: string;
}) {
  const subtotal = Number(input.subtotal) || 0;
  const confirmed = Number(input.amountConfirmed) || 0;
  const total = Math.max(subtotal, confirmed);
  const paidLate =
    Boolean(input.dueDate) && input.paidAt.slice(0, 10) > input.dueDate;
  const lateFeeAmount = paidLate
    ? Math.round((total - subtotal) * 100) / 100
    : 0;
  return { total, lateFeeAmount };
}

export function isChargeBeforeContractStart(
  period: unknown,
  contractStartDate: unknown,
) {
  const normalizedPeriod = normalizePeriod(period);
  const contractStartPeriod = resolveContractStartPeriod(contractStartDate);
  return Boolean(
    normalizedPeriod &&
      contractStartPeriod &&
      normalizedPeriod < contractStartPeriod,
  );
}

function buildClosedState(
  statusLabel: "paid" | "cancelled",
): DerivedChargeState {
  return {
    bucket: "closed",
    statusLabel,
    overdueDays: 0,
    isOpen: false,
    isOverdue: false,
    isDelinquent: false,
    isPreContract: false,
  };
}

function resolveOverdueDays(
  dueDate: unknown,
  storedOverdueDays: unknown,
  today = new Date(),
) {
  const parsedDueDate = parseDateOnly(dueDate);
  if (!parsedDueDate) {
    const fallback = Number(storedOverdueDays ?? 0);
    return Number.isFinite(fallback) && fallback > 0 ? Math.trunc(fallback) : 0;
  }

  const delta = Math.floor(
    (startOfDay(today).getTime() - parsedDueDate.getTime()) / 86400000,
  );
  return delta > 0 ? delta : 0;
}

function normalizePeriod(value: unknown) {
  const normalized = String(value ?? "").trim();
  return /^\d{4}-\d{2}$/.test(normalized) ? normalized : "";
}

function parseDateOnly(value: unknown) {
  const normalized = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return null;
  }

  const parsed = new Date(`${normalized}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return startOfDay(parsed);
}

function startOfDay(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

const DAY_MS = 86_400_000;

// Late fee of an open charge accrued up to `asOf`: subtotal x daily rate x days
// past the due date. Same rule as the daily overdue refresh in charges.ts.
export function resolveOpenChargeTotals(input: {
  subtotal: number;
  dueDate: string;
  dailyRate: number;
  asOf: string;
}) {
  const subtotal = Number(input.subtotal) || 0;
  const due = Date.parse(`${String(input.dueDate).slice(0, 10)}T00:00:00Z`);
  const at = Date.parse(`${String(input.asOf).slice(0, 10)}T00:00:00Z`);
  const overdueDays =
    Number.isFinite(due) && Number.isFinite(at) && at > due
      ? Math.floor((at - due) / DAY_MS)
      : 0;
  const rate = Number(input.dailyRate);
  const lateFeeAmount =
    Number.isFinite(rate) && rate > 0
      ? Math.round(subtotal * rate * overdueDays * 100) / 100
      : 0;
  return {
    overdueDays,
    lateFeeAmount,
    total: Math.round((subtotal + lateFeeAmount) * 100) / 100,
  };
}

// Charge updates for an approved Mercado Pago payment. A single-charge payment
// records the amount paid as the charge total. A debt payment covers several
// charges whose totals (late fee included) were summed at checkout, so each
// charge keeps its own total and late fee.
export function buildMercadoPagoChargeUpdates(
  payment: { chargeId?: unknown; chargeIds?: unknown },
  confirmedAmount: number,
  paidAt: string,
) {
  const chargeIds =
    Array.isArray(payment.chargeIds) && payment.chargeIds.length
      ? payment.chargeIds.map(String)
      : [String(payment.chargeId ?? "")];
  const ids = chargeIds.filter(
    (id, index) => id && chargeIds.indexOf(id) === index,
  );
  // Without a positive confirmed amount the stored total is kept as it is.
  const single = ids.length === 1 && Number(confirmedAmount) > 0;
  return ids.map((chargeId) => ({
    chargeId,
    update: {
      status: "paid",
      paidAt,
      overdueDays: 0,
      updatedAt: paidAt,
      ...(single ? { total: Number(confirmedAmount), lateFeeAmount: 0 } : {}),
    } as Record<string, unknown>,
  }));
}
