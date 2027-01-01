import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import {
  basisPointsOf,
  formatMoney,
  parseAmount,
  percentOf,
  quickTenderOptions,
  roundDiv,
  toMajorString,
} from '../src/lib/money';
import {
  addLineToCart,
  cartLineFromProduct,
  computeTotals,
  discountAmount,
  lineTotal,
  mergeLines,
  setLineQty,
} from '../src/lib/cart';
import { can, canManageSettings, canRefund, canViewReports, type Area } from '../src/lib/permissions';
import { buildZReport, summarizeSales } from '../src/db/auditCore';
import { receiptSummary, formatReceiptNo } from '../src/lib/receipt';
import { toCsv } from '../src/lib/csv';
import { chargeWithPaystack, paystackConfigError } from '../src/lib/paystack';
import type { CartLine, Product, Refund, Sale, Shift, User } from '../src/types';
import { resolveRange, dateKey } from '../src/lib/dates';

function product(id: string, price: number, costPrice: number, extra: Partial<Product> = {}): Product {
  return {
    id,
    name: `Item ${id}`,
    categoryId: 'cat_food',
    price,
    costPrice,
    sku: id.toUpperCase(),
    barcode: '',
    trackStock: true,
    stockQty: 50,
    lowStockThreshold: 5,
    modifierIds: [],
    emoji: '🍛',
    active: true,
    createdAt: '',
    updatedAt: '',
    ...extra,
  };
}

describe('money math', () => {
  it('parses typed amounts into integer pesewas', () => {
    expect(parseAmount('12')).toBe(1200);
    expect(parseAmount('12.5')).toBe(1250);
    expect(parseAmount('12.05')).toBe(1205);
    expect(parseAmount('1,250.75')).toBe(125075);
    expect(parseAmount('₵ 5')).toBe(500);
    expect(parseAmount('0')).toBe(0);
    expect(parseAmount('-2.5')).toBe(-250);
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('1.234')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('1e3')).toBeNull();
  });

  it('formats pesewas with symbol, separators and sign', () => {
    expect(formatMoney(125050)).toBe('₵1,250.50');
    expect(formatMoney(5)).toBe('₵0.05');
    expect(formatMoney(-250)).toBe('-₵2.50');
    expect(formatMoney(0)).toBe('₵0.00');
    expect(formatMoney(123456789, '$')).toBe('$1,234,567.89');
    expect(toMajorString(125050)).toBe('1250.50');
    expect(toMajorString(-5)).toBe('-0.05');
  });

  it('rounds half up to the pesewa', () => {
    expect(roundDiv(5, 2)).toBe(3);
    expect(roundDiv(4, 2)).toBe(2);
    expect(percentOf(100, 10.5)).toBe(11);
    expect(percentOf(999, 15)).toBe(150);
    expect(percentOf(1000, 3)).toBe(30);
    expect(percentOf(1000, 0)).toBe(0);
    expect(basisPointsOf(10000, 1500)).toBe(1500);
    expect(basisPointsOf(3333, 1500)).toBe(500);
    expect(basisPointsOf(10, 1500)).toBe(2);
  });

  it('suggests quick cash tenders that cover the due amount', () => {
    const opts = quickTenderOptions(6505);
    expect(opts[0]).toBe(6505);
    expect(opts.every((o) => o >= 6505)).toBe(true);
    expect(opts).toContain(7000);
    expect(opts).toContain(10000);
    expect(quickTenderOptions(0)).toEqual([]);
  });
});

describe('cart math', () => {
  it('computes line totals with modifiers, quantity and discounts', () => {
    const p = product('a', 6500, 2800, { name: 'Jollof' });
    let line = cartLineFromProduct(p, [{ id: 'm1', name: 'Extra sauce', priceDelta: 500 }], 'extra spicy', 2);
    expect(lineTotal(line)).toBe(14000);
    line = { ...line, discount: { type: 'percent', value: 10 } };
    expect(lineTotal(line)).toBe(12600);
    line = { ...line, discount: { type: 'fixed', value: 2000 } };
    expect(lineTotal(line)).toBe(12000);
    line = { ...line, discount: { type: 'fixed', value: 999999 } };
    expect(lineTotal(line)).toBe(0);
    expect(discountAmount(1000, { type: 'percent', value: 150 })).toBe(1000);
    expect(discountAmount(1000, null)).toBe(0);
  });

  it('computes cart totals with line discounts, cart discount percent/fixed and tax', () => {
    const a = cartLineFromProduct(product('a', 6500, 2800), [], '', 2); // 13000
    const b = cartLineFromProduct(product('b', 2500, 1400), [{ id: 'm', name: 'No ice', priceDelta: 0 }], 'no ice', 3); // 7500
    const lines: CartLine[] = [a, { ...b, discount: { type: 'fixed', value: 500 } }]; // b -> 7000
    const t = computeTotals(lines, { type: 'percent', value: 10 }, 1500);
    expect(t.subtotal).toBe(20000);
    expect(t.lineDiscountTotal).toBe(500);
    expect(t.cartDiscountAmount).toBe(2000);
    expect(t.taxable).toBe(18000);
    expect(t.taxAmount).toBe(2700);
    expect(t.total).toBe(20700);
    expect(t.itemCount).toBe(5);
    expect(t.cogs).toBe(2800 * 2 + 1400 * 3);

    const fixed = computeTotals(lines, { type: 'fixed', value: 3000 }, 1500);
    expect(fixed.cartDiscountAmount).toBe(3000);
    expect(fixed.taxable).toBe(17000);
    expect(fixed.taxAmount).toBe(2550);
    expect(fixed.total).toBe(19550);

    const clamped = computeTotals(lines, { type: 'fixed', value: 999999 }, 1500);
    expect(clamped.cartDiscountAmount).toBe(20000);
    expect(clamped.total).toBe(0);
  });

  it('merges identical plain lines but keeps customised lines separate', () => {
    const p = product('a', 6500, 2800);
    let lines = addLineToCart([], p, 1);
    lines = addLineToCart(lines, p, 2);
    expect(lines).toHaveLength(1);
    expect(lines[0].qty).toBe(3);
    const custom = cartLineFromProduct(p, [], 'extra spicy', 1);
    const withCustom = [...lines, custom];
    expect(withCustom).toHaveLength(2);
    const merged = mergeLines(withCustom, [custom]);
    expect(merged).toHaveLength(3);

    const other = addLineToCart([], product('b', 1500, 800), 1);
    const merged2 = mergeLines(withCustom, other);
    expect(merged2).toHaveLength(3);
    expect(setLineQty(withCustom, lines[0].lineId, 0)).toHaveLength(1);
    expect(setLineQty(withCustom, lines[0].lineId, 5)[0].qty).toBe(5);
  });
});

describe('roles and permissions', () => {
  it('blocks cashiers from settings, reports and refunds', () => {
    expect(can('admin', 'settings')).toBe(true);
    expect(can('manager', 'inventory')).toBe(true);
    expect(can('manager', 'audit')).toBe(true);
    expect(can('cashier', 'register')).toBe(true);
    expect(can('cashier', 'shifts')).toBe(true);
    expect(can('cashier', 'settings')).toBe(false);
    expect(can('cashier', 'inventory')).toBe(false);
    expect(can('cashier', 'dashboard')).toBe(false);
    expect(can('cashier', 'audit')).toBe(false);
    expect(can(undefined, 'register')).toBe(false);
    expect(canManageSettings('manager')).toBe(false);
    expect(canManageSettings('admin')).toBe(true);
    expect(canRefund('cashier')).toBe(false);
    expect(canRefund('manager')).toBe(true);
    expect(canViewReports('cashier')).toBe(false);
    const areas: Area[] = ['register', 'orders', 'inventory', 'shifts', 'dashboard', 'settings', 'audit'];
    expect(areas.filter((a) => can('cashier', a))).toEqual(['register', 'orders', 'shifts']);
  });
});

function makeSale(over: Partial<Sale> = {}): Sale {
  return {
    id: 's1',
    clientOrderId: 'c1',
    receiptNo: 'POS-000001',
    createdAt: '2027-01-01T10:00:00.000Z',
    cashierId: 'u',
    cashierName: 'Kofi',
    orderMode: 'dine_in',
    tableNo: '4',
    customerName: '',
    customerPhone: '',
    customerAddress: '',
    items: [
      {
        productId: 'a',
        name: 'Jollof',
        categoryId: 'cat_food',
        unitPrice: 6500,
        costPrice: 2800,
        qty: 2,
        modifiers: [],
        note: '',
        lineDiscount: null,
        lineTotal: 13000,
      },
    ],
    subtotal: 13000,
    lineDiscountTotal: 0,
    cartDiscount: null,
    cartDiscountAmount: 0,
    taxRateBp: 1500,
    taxAmount: 1950,
    total: 14950,
    cogs: 5600,
    payments: [{ method: 'cash', amount: 14950, tendered: 20000, change: 5050 }],
    changeDue: 5050,
    shiftId: 'sh1',
    status: 'completed',
    ...over,
  };
}

function makeRefund(over: Partial<Refund> = {}): Refund {
  return {
    id: 'r1',
    saleId: 's1',
    receiptNo: 'POS-000001',
    at: '2027-01-01T11:00:00.000Z',
    byId: 'u',
    byName: 'Ama',
    kind: 'refund',
    reason: 'Cold food',
    amount: 14950,
    taxAmount: 1950,
    cogs: 5600,
    items: [],
    payments: [{ method: 'cash', amount: 14950 }],
    shiftId: 'sh1',
    ...over,
  };
}

function makeShift(over: Partial<Shift> = {}): Shift {
  return {
    id: 'sh1',
    openedAt: '2027-01-01T08:00:00.000Z',
    openedById: 'u1',
    openedByName: 'Kofi',
    openingFloat: 20000,
    status: 'open',
    ...over,
  };
}

describe('Z-report math', () => {
  it('computes expected cash, payment breakdown and over/short to the pesewa', () => {
    const cashSale = makeSale({ id: 's1', payments: [{ method: 'cash', amount: 10000, tendered: 20000, change: 10000 }], total: 10000, taxAmount: 1304, cogs: 4000 });
    const splitSale = makeSale({
      id: 's2',
      payments: [
        { method: 'cash', amount: 5000, tendered: 5000, change: 0 },
        { method: 'momo', amount: 7500, momoPhone: '0244123456', momoRef: 'M1', momoStatus: 'confirmed' },
        { method: 'card', amount: 2000, reference: 'P1' },
      ],
      total: 14500,
      taxAmount: 1891,
      cogs: 6000,
    });
    const bankSale = makeSale({ id: 's3', payments: [{ method: 'bank', amount: 3000, reference: 'T1' }], total: 3000, taxAmount: 391, cogs: 1000 });
    const refund = makeRefund({ amount: 14950, taxAmount: 1950, payments: [{ method: 'cash', amount: 10000 }, { method: 'momo', amount: 4950 }] });
    const z = buildZReport({
      shift: makeShift({ openingFloat: 20000 }),
      sales: [cashSale, splitSale, bankSale],
      refunds: [refund],
      movements: [
        { id: 'm1', shiftId: 'sh1', at: '', type: 'drop', amount: 5000, reason: 'Safe', byId: 'u', byName: 'Kofi' },
        { id: 'm2', shiftId: 'sh1', at: '', type: 'payout', amount: 1500, reason: 'Ice', byId: 'u', byName: 'Kofi' },
      ],
      countedCash: 24450,
      countMode: 'guided',
      closedAt: '2027-01-01T22:00:00.000Z',
      closedByName: 'Ama',
    });
    expect(z.grossByMethod).toEqual({ cash: 15000, momo: 7500, card: 2000, bank: 3000 });
    expect(z.refundsByMethod).toEqual({ cash: 10000, momo: 4950, card: 0, bank: 0 });
    expect(z.netByMethod).toEqual({ cash: 5000, momo: 2550, card: 2000, bank: 3000 });
    expect(z.grossTotal).toBe(27500);
    expect(z.refundTotal).toBe(14950);
    expect(z.netTotal).toBe(12550);
    expect(z.dropsTotal).toBe(5000);
    expect(z.payoutsTotal).toBe(1500);
    // 20000 float + 15000 cash sales - 10000 cash refunds - 5000 drop - 1500 payout = 18500
    expect(z.expectedCash).toBe(18500);
    expect(z.overShort).toBe(5950);
    expect(z.saleCount).toBe(3);
    expect(z.refundCount).toBe(1);
    expect(z.taxTotal).toBe(1304 + 1891 + 391);
  });

  it('reports a short drawer as a negative number', () => {
    const z = buildZReport({
      shift: makeShift({ openingFloat: 10000 }),
      sales: [makeSale({ payments: [{ method: 'cash', amount: 5000, tendered: 5000, change: 0 }], total: 5000 })],
      refunds: [],
      movements: [],
      countedCash: 14900,
      countMode: 'blind',
      closedAt: '',
      closedByName: 'Kofi',
    });
    expect(z.expectedCash).toBe(15000);
    expect(z.overShort).toBe(-100);
  });
});

describe('sales summary', () => {
  it('computes gross profit, net sales and AOV after refunds', () => {
    const s1 = makeSale({ total: 11500, taxAmount: 1500, cogs: 4000 });
    const s2 = makeSale({ id: 's2', total: 23000, taxAmount: 3000, cogs: 8000 });
    const r = makeRefund({ amount: 11500, taxAmount: 1500, cogs: 4000, payments: [{ method: 'cash', amount: 11500 }] });
    const sum = summarizeSales([s1, s2], [r]);
    expect(sum.grossSales).toBe(34500);
    expect(sum.refundTotal).toBe(11500);
    expect(sum.netSales).toBe(23000);
    expect(sum.taxTotal).toBe(4500);
    expect(sum.cogs).toBe(8000);
    // net revenue ex tax (20000) - net cogs (8000) = 12000
    expect(sum.grossProfit).toBe(12000);
    expect(sum.orderCount).toBe(2);
    expect(sum.aov).toBe(11500);
    expect(summarizeSales([], []).aov).toBe(0);
  });
});

describe('receipt text and CSV', () => {
  it('builds a WhatsApp receipt summary with all key lines', () => {
    const sale = makeSale({
      items: [
        {
          productId: 'a',
          name: 'Jollof',
          categoryId: 'cat_food',
          unitPrice: 6500,
          costPrice: 2800,
          qty: 2,
          modifiers: [{ id: 'm', name: 'Extra spicy', priceDelta: 0 }],
          note: 'no onions',
          lineDiscount: null,
          lineTotal: 13000,
        },
      ],
    });
    const text = receiptSummary(sale, {
      businessName: 'My Business',
      phone: '+233 20 555 0100',
      currencySymbol: '₵',
      footer: 'Come back soon',
    });
    expect(text).toContain('*My Business*');
    expect(text).toContain('Receipt POS-000001');
    expect(text).toContain('2 x Jollof (+Extra spicy)');
    expect(text).toContain('Note: no onions');
    expect(text).toContain('Table 4');
    expect(text).toContain('*TOTAL: ₵149.50*');
    expect(text).toContain('Cash: ₵149.50');
    expect(text).toContain('Change: ₵50.50');
    expect(text).toContain('Come back soon');
    expect(text).not.toMatch(/saleslip/i);
    expect(formatReceiptNo(1)).toBe('POS-000001');
    expect(formatReceiptNo(123456)).toBe('POS-123456');
  });

  it('escapes CSV cells correctly and parses back with an independent parser', () => {
    const csv = toCsv(
      ['name', 'note', 'amount'],
      [
        ['Jollof, spicy', 'He said "hot"', 6500],
        ['Line\nbreak', null, 0],
      ]
    );
    const parsed = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true });
    expect(parsed.errors).toEqual([]);
    expect(parsed.data).toHaveLength(2);
    expect(parsed.data[0]).toEqual({ name: 'Jollof, spicy', note: 'He said "hot"', amount: '6500' });
    expect(parsed.data[1].name).toBe('Line\nbreak');
  });

  it('resolves dashboard date presets', () => {
    const now = new Date(2027, 0, 15, 14, 30);
    const today = resolveRange('today', undefined, undefined, now);
    expect(dateKey(today.from)).toBe('2027-01-15');
    expect(today.to.getTime()).toBeGreaterThanOrEqual(now.getTime());
    const y = resolveRange('yesterday', undefined, undefined, now);
    expect(dateKey(y.from)).toBe('2027-01-14');
    const wk = resolveRange('7d', undefined, undefined, now);
    expect(dateKey(wk.from)).toBe('2027-01-09');
    const m = resolveRange('30d', undefined, undefined, now);
    expect(dateKey(m.from)).toBe('2026-12-17');
    const c = resolveRange('custom', '2027-01-02', '2027-01-05', now);
    expect(dateKey(c.from)).toBe('2027-01-02');
    expect(dateKey(c.to)).toBe('2027-01-05');
  });
});

describe('Paystack adapter', () => {
  it('never crashes and reports clear errors when keys are empty', async () => {
    expect(paystackConfigError({ mode: 'manual', publicKey: '' })).toBeNull();
    expect(paystackConfigError({ mode: 'test', publicKey: '' })).toMatch(/no public key/i);
    expect(paystackConfigError({ mode: 'live', publicKey: '' })).toMatch(/no public key/i);
    expect(paystackConfigError({ mode: 'test', publicKey: 'sk_test_123' })).toMatch(/pk_/);
    expect(paystackConfigError({ mode: 'live', publicKey: 'pk_test_123' })).toMatch(/pk_live_/);
    expect(paystackConfigError({ mode: 'live', publicKey: 'pk_live_abc' })).toBeNull();

    const manual = await chargeWithPaystack({ mode: 'manual', publicKey: '' }, { email: 'a@b.co', amount: 1000, reference: 'R1' });
    expect(manual.status).toBe('pending');
    expect(manual.reference).toBe('R1');

    const missing = await chargeWithPaystack(null, { email: 'a@b.co', amount: 1000, reference: 'R2' });
    expect(missing.status).toBe('pending');

    const noKey = await chargeWithPaystack({ mode: 'live', publicKey: '' }, { email: 'a@b.co', amount: 1000, reference: 'R3' });
    expect(noKey.status).toBe('unavailable');
    expect(noKey.message).toMatch(/no public key/i);

    const badKey = await chargeWithPaystack({ mode: 'test', publicKey: 'nonsense' }, { email: 'a@b.co', amount: 1000, reference: 'R4' });
    expect(badKey.status).toBe('unavailable');
  });
});

describe('seed shape', () => {
  it('default users carry roles', () => {
    const u: User = { id: 'x', name: 'X', role: 'cashier', pinHash: '', pinSalt: '', active: true };
    expect(can(u.role, 'register')).toBe(true);
  });
});
