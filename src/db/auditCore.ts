import type { PaymentMethod, Refund, Sale, Shift, ZReport } from '../types';

export const METHODS: PaymentMethod[] = ['cash', 'momo', 'card', 'bank'];

export function emptyMethods(): Record<PaymentMethod, number> {
  return { cash: 0, momo: 0, card: 0, bank: 0 };
}

/** Sum of payment amounts per method for a sale. */
export function saleMethodTotals(sale: Sale): Record<PaymentMethod, number> {
  const out = emptyMethods();
  for (const p of sale.payments) out[p.method] += p.amount;
  return out;
}

/**
 * Build the Z-report for a shift from its sales, refunds and cash movements.
 * expectedCash = opening float + cash sales - cash refunds - drops - payouts
 * overShort = counted cash - expected cash
 */
export function buildZReport(input: {
  shift: Shift;
  sales: Sale[];
  refunds: Refund[];
  movements: Array<{ type: 'drop' | 'payout'; amount: number }>;
  countedCash: number;
  countMode: 'blind' | 'guided';
  closedAt: string;
  closedByName: string;
}): ZReport {
  const { shift, sales, refunds, movements, countedCash, countMode, closedAt, closedByName } = input;
  const grossByMethod = emptyMethods();
  const refundsByMethod = emptyMethods();
  let grossTotal = 0;
  let refundTotal = 0;
  let taxTotal = 0;

  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const m = saleMethodTotals(s);
    for (const k of METHODS) grossByMethod[k] += m[k];
    grossTotal += s.total;
    taxTotal += s.taxAmount;
  }
  for (const r of refunds) {
    for (const p of r.payments) refundsByMethod[p.method] += p.amount;
    refundTotal += r.amount;
    taxTotal -= r.taxAmount;
  }
  const netByMethod = emptyMethods();
  for (const k of METHODS) netByMethod[k] = grossByMethod[k] - refundsByMethod[k];

  const dropsTotal = movements.filter((m) => m.type === 'drop').reduce((a, m) => a + m.amount, 0);
  const payoutsTotal = movements.filter((m) => m.type === 'payout').reduce((a, m) => a + m.amount, 0);
  const cashSales = grossByMethod.cash;
  const cashRefunds = refundsByMethod.cash;
  const expectedCash = shift.openingFloat + cashSales - cashRefunds - dropsTotal - payoutsTotal;
  const overShort = countedCash - expectedCash;

  return {
    shiftId: shift.id,
    openedAt: shift.openedAt,
    closedAt,
    openedByName: shift.openedByName,
    closedByName,
    openingFloat: shift.openingFloat,
    saleCount: sales.filter((s) => s.status === 'completed').length,
    refundCount: refunds.length,
    grossByMethod,
    refundsByMethod,
    netByMethod,
    grossTotal,
    refundTotal,
    netTotal: grossTotal - refundTotal,
    taxTotal,
    dropsTotal,
    payoutsTotal,
    cashSales,
    cashRefunds,
    expectedCash,
    countedCash,
    overShort,
    countMode,
  };
}

export interface SalesSummary {
  saleCount: number;
  refundCount: number;
  voidCount: number;
  grossSales: number;
  refundTotal: number;
  voidTotal: number;
  netSales: number;
  netSalesExTax: number;
  taxTotal: number;
  discountTotal: number;
  netCogs: number;
  grossProfit: number;
  aov: number;
  itemsSold: number;
  byMethod: Record<PaymentMethod, number>;
  pendingMomo: number;
}

export function summarizeSales(sales: Sale[], refunds: Refund[]): SalesSummary {
  const completed = sales.filter((s) => s.status === 'completed');
  const refundRecs = refunds.filter((r) => r.kind === 'refund');
  const voidRecs = refunds.filter((r) => r.kind === 'void');

  const grossSales = completed.reduce((a, s) => a + s.total, 0);
  const taxTotal = completed.reduce((a, s) => a + s.taxAmount, 0);
  const discountTotal = completed.reduce((a, s) => a + s.lineDiscountTotal + s.cartDiscountAmount, 0);
  const cogs = completed.reduce((a, s) => a + s.cogs, 0);
  const itemsSold = completed.reduce((a, s) => a + s.items.reduce((x, i) => x + i.qty, 0), 0);
  const byMethod = emptyMethods();
  let pendingMomo = 0;
  for (const s of completed) {
    for (const p of s.payments) {
      byMethod[p.method] += p.amount;
      if (p.method === 'momo' && p.momoStatus === 'pending') pendingMomo += p.amount;
    }
  }
  for (const r of refunds) {
    for (const p of r.payments) byMethod[p.method] -= p.amount;
  }

  const refundTotal = refundRecs.reduce((a, r) => a + r.amount, 0);
  const voidTotal = voidRecs.reduce((a, r) => a + r.amount, 0);
  const reverseTax = refunds.reduce((a, r) => a + r.taxAmount, 0);
  const reverseCogs = refunds.reduce((a, r) => a + r.cogs, 0);

  const netSales = grossSales - refundTotal - voidTotal;
  const taxNet = taxTotal - reverseTax;
  const netCogs = cogs - reverseCogs;
  const netSalesExTax = netSales - taxNet;

  return {
    saleCount: completed.length,
    refundCount: refundRecs.length,
    voidCount: voidRecs.length,
    grossSales,
    refundTotal,
    voidTotal,
    netSales,
    netSalesExTax,
    taxTotal: taxNet,
    discountTotal,
    netCogs,
    grossProfit: netSalesExTax - netCogs,
    aov: completed.length ? Math.round(netSales / completed.length) : 0,
    itemsSold,
    byMethod,
    pendingMomo,
  };
}

export interface ProductStat {
  productId: string;
  name: string;
  categoryId: string;
  qty: number;
  revenue: number;
  profit: number;
}

export function productStats(sales: Sale[], refunds: Refund[]): ProductStat[] {
  const map = new Map<string, ProductStat>();
  const add = (saleItem: Sale['items'][number], sign: number) => {
    const cur =
      map.get(saleItem.productId) ??
      { productId: saleItem.productId, name: saleItem.name, categoryId: saleItem.categoryId, qty: 0, revenue: 0, profit: 0 };
    const qty = sign * saleItem.qty;
    cur.qty += qty;
    cur.revenue += sign * saleItem.lineTotal;
    cur.profit += sign * (saleItem.lineTotal - saleItem.costPrice * saleItem.qty);
    cur.name = saleItem.name;
    map.set(saleItem.productId, cur);
  };
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    for (const it of s.items) add(it, 1);
  }
  for (const r of refunds) {
    for (const it of r.items) add(it, -1);
  }
  return Array.from(map.values()).filter((p) => p.qty !== 0 || p.revenue !== 0);
}

export interface CashierStat {
  cashierId: string;
  name: string;
  saleCount: number;
  netSales: number;
}

export function cashierStats(sales: Sale[], refunds: Refund[]): CashierStat[] {
  const map = new Map<string, CashierStat>();
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const cur = map.get(s.cashierId) ?? { cashierId: s.cashierId, name: s.cashierName, saleCount: 0, netSales: 0 };
    cur.saleCount += 1;
    cur.netSales += s.total;
    cur.name = s.cashierName;
    map.set(s.cashierId, cur);
  }
  for (const r of refunds) {
    const cur = map.get(r.byId);
    if (cur) cur.netSales -= r.amount;
  }
  return Array.from(map.values()).sort((a, b) => b.netSales - a.netSales);
}

export function hourlySales(sales: Sale[]): Array<{ hour: number; total: number; count: number }> {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, total: 0, count: 0 }));
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const h = new Date(s.createdAt).getHours();
    buckets[h].total += s.total;
    buckets[h].count += 1;
  }
  return buckets;
}

export function dailySales(sales: Sale[], refunds: Refund[], from: Date, to: Date): Array<{ day: string; total: number; count: number }> {
  // Group by local calendar day using local date keys.
  const pad = (n: number) => String(n).padStart(2, '0');
  const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const map = new Map<string, { day: string; total: number; count: number }>();
  const start = new Date(from.getTime());
  start.setHours(0, 0, 0, 0);
  const end = new Date(to.getTime());
  end.setHours(0, 0, 0, 0);
  for (let d = start; d.getTime() <= end.getTime(); d.setDate(d.getDate() + 1)) {
    map.set(key(d), { day: key(d), total: 0, count: 0 });
  }
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const k = key(new Date(s.createdAt));
    const cur = map.get(k);
    if (cur) {
      cur.total += s.total;
      cur.count += 1;
    }
  }
  for (const r of refunds) {
    const k = key(new Date(r.at));
    const cur = map.get(k);
    if (cur) cur.total -= r.amount;
  }
  return Array.from(map.values());
}
