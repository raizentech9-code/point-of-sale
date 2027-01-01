import type { AuditRecord, CashMovement, PaymentMethod, Refund, Sale, Shift, StockAdjustment, ZReport } from '../types';

export interface ZReportInput {
  shift: Shift;
  sales: Sale[];
  refunds: Refund[];
  movements: CashMovement[];
  countedCash: number;
  countMode: 'blind' | 'guided';
  closedAt: string;
  closedByName: string;
}

const METHODS: PaymentMethod[] = ['cash', 'momo', 'card', 'bank'];

export function emptyMethodMap(): Record<PaymentMethod, number> {
  return { cash: 0, momo: 0, card: 0, bank: 0 };
}

/**
 * Pure Z-report math.
 * - Gross sales: every sale rung up during the shift (refunded/voided ones included).
 * - Refunds: reversals recorded during the shift (refunds store keyed by shift).
 * - Expected cash = opening float + cash sales - cash refunds - cash drops - paid outs.
 * - Over/short = counted cash - expected cash (positive = over, negative = short).
 */
export function buildZReport(input: ZReportInput): ZReport {
  const { shift, sales, refunds, movements, countedCash, countMode, closedAt, closedByName } = input;
  const grossByMethod = emptyMethodMap();
  const refundsByMethod = emptyMethodMap();
  let taxTotal = 0;
  let grossTotal = 0;

  for (const sale of sales) {
    for (const p of sale.payments) {
      grossByMethod[p.method] += p.amount;
      grossTotal += p.amount;
    }
    taxTotal += sale.taxAmount;
  }

  let refundTotal = 0;
  for (const refund of refunds) {
    for (const p of refund.payments) {
      refundsByMethod[p.method] += p.amount;
      refundTotal += p.amount;
    }
  }

  const netByMethod = emptyMethodMap();
  for (const m of METHODS) netByMethod[m] = grossByMethod[m] - refundsByMethod[m];

  let dropsTotal = 0;
  let payoutsTotal = 0;
  for (const mv of movements) {
    if (mv.type === 'drop') dropsTotal += mv.amount;
    else payoutsTotal += mv.amount;
  }

  const netTotal = grossTotal - refundTotal;
  const expectedCash = shift.openingFloat + grossByMethod.cash - refundsByMethod.cash - dropsTotal - payoutsTotal;
  const overShort = countedCash - expectedCash;

  return {
    shiftId: shift.id,
    openedAt: shift.openedAt,
    closedAt,
    openedByName: shift.openedByName,
    closedByName,
    openingFloat: shift.openingFloat,
    saleCount: sales.length,
    refundCount: refunds.length,
    grossByMethod,
    refundsByMethod,
    netByMethod,
    grossTotal,
    refundTotal,
    netTotal,
    taxTotal,
    dropsTotal,
    payoutsTotal,
    cashSales: grossByMethod.cash,
    cashRefunds: refundsByMethod.cash,
    expectedCash,
    countedCash,
    overShort,
    countMode,
  };
}

/** Aggregate net sales / profit for a date range. Used by the dashboard and tests. */
export interface SalesSummary {
  grossSales: number;
  refundTotal: number;
  netSales: number;
  taxTotal: number;
  cogs: number;
  grossProfit: number;
  orderCount: number;
  refundCount: number;
  aov: number;
  discountTotal: number;
}

export function summarizeSales(sales: Sale[], refunds: Refund[]): SalesSummary {
  let grossSales = 0;
  let taxTotal = 0;
  let cogs = 0;
  let discountTotal = 0;
  for (const s of sales) {
    grossSales += s.total;
    taxTotal += s.taxAmount;
    cogs += s.cogs;
    discountTotal += s.lineDiscountTotal + s.cartDiscountAmount;
  }
  let refundTotal = 0;
  let refundCogs = 0;
  for (const r of refunds) {
    refundTotal += r.amount;
    refundCogs += r.cogs;
  }
  const netSales = grossSales - refundTotal;
  // Gross profit = net revenue excluding tax minus cost of goods sold (net of refunded goods).
  const grossProfit = netSales - (taxTotal - refunds.reduce((a, r) => a + r.taxAmount, 0)) - (cogs - refundCogs);
  const orderCount = sales.length;
  return {
    grossSales,
    refundTotal,
    netSales,
    taxTotal,
    cogs: cogs - refundCogs,
    grossProfit,
    orderCount,
    refundCount: refunds.length,
    aov: orderCount > 0 ? Math.round(netSales / orderCount) : 0,
    discountTotal,
  };
}

export function stockAfterSale(previousQty: number, qty: number): number {
  return previousQty - qty;
}

export function stockAfterReturn(previousQty: number, qty: number): number {
  return previousQty + qty;
}

export function stockAdjustment(
  product: { id: string; name: string; stockQty: number },
  type: StockAdjustment['type'],
  delta: number,
  reason: string,
  actor: { id: string; name: string },
  at: string
): { next: StockAdjustment['newQty']; record: StockAdjustment } {
  const previousQty = product.stockQty;
  const newQty = previousQty + delta;
  return {
    next: newQty,
    record: {
      id: '',
      at,
      productId: product.id,
      productName: product.name,
      type,
      qtyChange: delta,
      previousQty,
      newQty,
      reason,
      byId: actor.id,
      byName: actor.name,
    },
  };
}

export type { AuditRecord };
