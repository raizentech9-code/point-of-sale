import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { closeDb, destroyDb, useDbName } from '../src/db/db';
import {
  RepoError,
  addCashMovement,
  adjustStock,
  authenticate,
  closeShift,
  completeSale,
  createProduct,
  deleteCategory,
  getOpenShift,
  getShiftData,
  getSettings,
  listAudit,
  listCategories,
  listHeldOrders,
  listModifiers,
  listProducts,
  listRefunds,
  listSales,
  listShifts,
  mergeHeldOrders,
  openShift,
  previewZReport,
  putCategory,
  refundSale,
  saveHeldOrder,
  saveSettings,
  splitHeldOrder,
  updateProduct,
  type Actor,
} from '../src/db/repo';
import { seedDatabase, DEFAULT_PINS } from '../src/db/seed';
import { backupToJson, exportBackup, factoryReset, parseBackup, restoreBackup } from '../src/db/backup';
import { cartLineFromProduct, computeTotals } from '../src/lib/cart';
import { buildInventoryCsv, buildSalesCsv, buildShiftsCsv } from '../src/lib/exports';
import { summarizeSales } from '../src/db/auditCore';
import type { CartLine, Payment, Product } from '../src/types';

const DB = `pos-test-${Math.random().toString(36).slice(2)}`;
const admin: Actor = { id: 'usr_admin', name: 'Robert (Owner)', role: 'admin' };
const cashier: Actor = { id: 'usr_cashier', name: 'Kofi Boateng', role: 'cashier' };

let products: Product[] = [];

async function prod(id: string): Promise<Product> {
  const p = products.find((x) => x.id === id);
  if (!p) throw new Error(`no product ${id}`);
  return p;
}

async function reloadProducts(): Promise<void> {
  products = await listProducts();
}

function line(p: Product, qty: number, opts: Partial<CartLine> = {}): CartLine {
  return { ...cartLineFromProduct(p, opts.modifiers ?? [], opts.note ?? '', qty), discount: opts.discount ?? null };
}

beforeAll(async () => {
  await useDbName(DB);
  const seeded = await seedDatabase(new Date());
  expect(seeded).toBe(true);
  await reloadProducts();
});

afterAll(async () => {
  await destroyDb(DB);
});

describe('seed and persistence', () => {
  it('seeds settings, categories, modifiers, products, users and sample sales', async () => {
    const settings = await getSettings();
    expect(settings.businessName).toBeTruthy();
    expect(settings.currencySymbol).toBe('₵');
    expect(settings.taxRateBp).toBe(1500);
    expect(settings.paystack).toEqual({ mode: 'manual', publicKey: '' });
    const cats = await listCategories();
    expect(cats.map((c) => c.name)).toEqual(['Food', 'Drinks', 'Cocktails', 'Shisha/Extras', 'Takeaway']);
    expect((await listModifiers()).length).toBeGreaterThanOrEqual(6);
    expect(products.length).toBeGreaterThanOrEqual(15);
    expect(products.every((p) => Number.isInteger(p.price) && Number.isInteger(p.costPrice))).toBe(true);
    const sales = await listSales();
    expect(sales.length).toBeGreaterThanOrEqual(20);
    const methods = new Set(sales.flatMap((s) => s.payments.map((p) => p.method)));
    expect(methods).toEqual(new Set(['cash', 'momo', 'card', 'bank']));
    const refunds = await listRefunds();
    expect(refunds).toHaveLength(0);
    // Seed is idempotent: a second call does nothing.
    expect(await seedDatabase(new Date())).toBe(false);

    // Seeded stock equals starting stock minus sold quantities.
    for (const p of products) {
      if (!p.trackStock) continue;
      const sold = sales.reduce((a, s) => a + s.items.filter((i) => i.productId === p.id).reduce((b, i) => b + i.qty, 0), 0);
      const adjustments = (await import('../src/db/repo')).listStockAdjustments;
      const adjs = await adjustments(1000);
      const adjSale = adjs.filter((a) => a.productId === p.id && a.type === 'sale').reduce((a, x) => a + x.qtyChange, 0);
      expect(adjSale).toBe(sold === 0 ? 0 : -sold);
    }
  });

  it('imports Unique index for receipt numbers and keeps low-stock items flagged', async () => {
    const sales = await listSales();
    const nums = sales.map((s) => s.receiptNo).sort();
    expect(new Set(nums).size).toBe(nums.length);
    expect(nums[0]).toBe('POS-000001');
    const water = await prod('prd_water');
    expect(water.stockQty).toBe(9);
    expect(water.stockQty).toBeLessThanOrEqual(water.lowStockThreshold);
    const shisha = await prod('prd_mint_shisha');
    expect(shisha.stockQty).toBe(5);
  });

  it('seeds a closed, balanced historical shift with a Z-report', async () => {
    const shifts = await listShifts();
    expect(shifts).toHaveLength(1);
    const shift = shifts[0];
    expect(shift.status).toBe('closed');
    expect(shift.zReport).toBeDefined();
    expect(shift.zReport!.overShort).toBe(0);
    expect(shift.zReport!.expectedCash).toBe(shift.zReport!.countedCash);
    expect(shift.zReport!.saleCount).toBe((await listSales()).length);
    expect(shift.zReport!.grossTotal).toBeGreaterThan(0);
    expect(shift.zReport!.dropsTotal).toBe(5000);
    expect(shift.zReport!.payoutsTotal).toBe(1500);
    expect(await getOpenShift()).toBeUndefined();
  });

  it('authenticates seeded PINs and rejects wrong PINs', async () => {
    expect((await authenticate(DEFAULT_PINS.admin))?.role).toBe('admin');
    expect((await authenticate(DEFAULT_PINS.manager))?.role).toBe('manager');
    expect((await authenticate(DEFAULT_PINS.cashier))?.role).toBe('cashier');
    expect(await authenticate('9999')).toBeNull();
    expect(await authenticate('12')).toBeNull();
  });

  it('keeps data after closing and reopening the database (reload persistence)', async () => {
    const before = (await listSales()).length;
    await closeDb();
    const after = (await listSales()).length;
    expect(after).toBe(before);
    await useDbName(DB);
    expect((await listSales()).length).toBe(before);
    expect((await listProducts()).length).toBe(products.length);
    await reloadProducts();
  });
});

describe('register, checkout and stock', () => {
  let shiftId = '';
  let saleId = '';
  let clientOrderId = '';
  let receiptNo = '';
  let jollofBefore = 0;
  let mojitoBefore = 0;

  it('opens a shift with a starting float and refuses a second open shift', async () => {
    const shift = await openShift(20000, cashier);
    shiftId = shift.id;
    expect((await getOpenShift())?.id).toBe(shift.id);
    await expect(openShift(10000, admin)).rejects.toThrow(/already open/i);
    await expect(openShift(-5, admin)).rejects.toThrow(RepoError);
  });

  it('completes a full sale with modifier, note, discounts and split cash + momo', async () => {
    const jollof = await prod('prd_jollof');
    const mojito = await prod('prd_mojito');
    jollofBefore = jollof.stockQty;
    mojitoBefore = mojito.stockQty;
    const lines = [
      line(jollof, 2, {
        modifiers: [{ id: 'mod_extra_spicy', name: 'Extra spicy', priceDelta: 0 }],
        note: 'extra spicy, no onions',
        discount: { type: 'fixed', value: 500 },
      }),
      line(mojito, 1, { modifiers: [{ id: 'mod_no_ice', name: 'No ice', priceDelta: 0 }], note: 'no ice' }),
    ];
    // Jollof 13000 - 500 = 12500, Mojito 7000 => subtotal 19500; cart 10% => 1950; taxable 17550; tax 15% = 2633 (2632.5 rounds up); total 20183
    const expectedTotals = computeTotals(lines, { type: 'percent', value: 10 }, 1500);
    expect(expectedTotals.subtotal).toBe(19500);
    expect(expectedTotals.cartDiscountAmount).toBe(1950);
    expect(expectedTotals.taxAmount).toBe(2633);
    expect(expectedTotals.total).toBe(20183);

    clientOrderId = 'test-checkout-1';
    const payments: Payment[] = [
      { method: 'cash', amount: 12000, tendered: 15000 },
      { method: 'momo', amount: expectedTotals.total - 12000, momoPhone: '0244 123 456', momoRef: 'MOMO-TEST-1', momoStatus: 'pending' },
    ];
    const sale = await completeSale({
      clientOrderId,
      lines,
      cartDiscount: { type: 'percent', value: 10 },
      orderMode: 'dine_in',
      tableNo: '7',
      payments,
      actor: cashier,
    });
    saleId = sale.id;
    receiptNo = sale.receiptNo;
    expect(sale.total).toBe(20183);
    expect(sale.subtotal).toBe(19500);
    expect(sale.lineDiscountTotal).toBe(500);
    expect(sale.cartDiscountAmount).toBe(1950);
    expect(sale.taxAmount).toBe(2633);
    expect(sale.changeDue).toBe(3000);
    expect(sale.payments).toHaveLength(2);
    expect(sale.payments[0]).toMatchObject({ method: 'cash', amount: 12000, tendered: 15000, change: 3000 });
    expect(sale.payments[1]).toMatchObject({ method: 'momo', amount: 8183, momoPhone: '0244123456', momoRef: 'MOMO-TEST-1', momoStatus: 'pending' });
    expect(sale.shiftId).toBe(shiftId);
    expect(sale.cashierName).toBe('Kofi Boateng');
    expect(sale.items[0].note).toBe('extra spicy, no onions');
    expect(sale.items[0].modifiers[0].name).toBe('Extra spicy');
    expect(sale.receiptNo).toMatch(/^POS-\d{6}$/);

    // Stock deducted by quantity
    await reloadProducts();
    expect((await prod('prd_jollof')).stockQty).toBe(jollofBefore - 2);
    expect((await prod('prd_mojito')).stockQty).toBe(mojitoBefore - 1);

    // Audit log records the discount and the sale
    const audit = await listAudit();
    expect(audit.some((a) => a.action === 'discount' && a.details?.receiptNo === sale.receiptNo && a.actorName === 'Kofi Boateng')).toBe(true);
    expect(audit.some((a) => a.action === 'sale' && a.details?.receiptNo === sale.receiptNo)).toBe(true);
  });

  it('is idempotent: re-submitting the same clientOrderId returns the same sale without double stock deduction', async () => {
    const jollof = await prod('prd_jollof');
    const before = jollof.stockQty;
    const salesBefore = (await listSales()).length;
    const retry = await completeSale({
      clientOrderId,
      lines: [line(jollof, 2)],
      cartDiscount: null,
      orderMode: 'dine_in',
      payments: [{ method: 'cash', amount: 999999, tendered: 999999 }],
      actor: cashier,
    });
    expect(retry.id).toBe(saleId);
    expect(retry.receiptNo).toBe(receiptNo);
    expect((await listSales()).length).toBe(salesBefore);
    await reloadProducts();
    expect((await prod('prd_jollof')).stockQty).toBe(before);
  });

  it('rejects bad payments, insufficient stock and empty carts with clear errors', async () => {
    const coke = await prod('prd_coke');
    const base = { orderMode: 'dine_in' as const, actor: cashier, cartDiscount: null };
    await expect(completeSale({ ...base, clientOrderId: 'bad-1', lines: [], payments: [{ method: 'cash', amount: 100, tendered: 100 }] })).rejects.toThrow(/empty/i);
    await expect(
      completeSale({ ...base, clientOrderId: 'bad-2', lines: [line(coke, 1)], payments: [{ method: 'cash', amount: 100, tendered: 100 }] })
    ).rejects.toThrow(/short/i);
    await expect(
      completeSale({
        ...base,
        clientOrderId: 'bad-3',
        lines: [line(coke, 1)],
        payments: [{ method: 'momo', amount: 1725, momoPhone: '123', momoRef: 'R', momoStatus: 'confirmed' }],
      })
    ).rejects.toThrow(/phone/i);
    await expect(
      completeSale({
        ...base,
        clientOrderId: 'bad-4',
        lines: [line(coke, 1)],
        payments: [{ method: 'momo', amount: 1725, momoPhone: '0244123456', momoRef: '', momoStatus: 'confirmed' }],
      })
    ).rejects.toThrow(/reference/i);
    await expect(
      completeSale({
        ...base,
        clientOrderId: 'bad-5',
        lines: [line(coke, 1)],
        payments: [{ method: 'card', amount: 5000, reference: 'X' }],
      })
    ).rejects.toThrow(/more than/i);
    await expect(
      completeSale({
        ...base,
        clientOrderId: 'bad-6',
        lines: [line(coke, 1)],
        payments: [{ method: 'cash', amount: 2000, tendered: 1000 }],
      })
    ).rejects.toThrow(/tendered/i);
    const water = await prod('prd_water');
    const waterTotal = computeTotals([line(water, 10)], null, 1500).total;
    const salesBefore = (await listSales()).length;
    await expect(
      completeSale({
        ...base,
        clientOrderId: 'bad-7',
        lines: [line(water, 10)],
        payments: [{ method: 'cash', amount: waterTotal, tendered: waterTotal }],
      })
    ).rejects.toThrow(/not enough stock/i);
    // Nothing was persisted by the failed attempts
    expect((await listSales()).length).toBe(salesBefore);
    await reloadProducts();
    expect((await prod('prd_water')).stockQty).toBe(water.stockQty);
  });

  it('restores stock, writes audit log and updates net sales on refund and blocks double refunds', async () => {
    await reloadProducts();
    const jollofBeforeRefund = (await prod('prd_jollof')).stockQty;
    const mojitoBeforeRefund = (await prod('prd_mojito')).stockQty;
    const sales = await listSales();
    const refunds = await listRefunds();
    const before = summarizeSales(sales, refunds);

    const refund = await refundSale(saleId, admin, 'Customer changed mind', 'refund');
    expect(refund.amount).toBe(20183);
    expect(refund.kind).toBe('refund');
    expect(refund.shiftId).toBe(shiftId);
    expect(refund.payments).toEqual([
      { method: 'cash', amount: 12000 },
      { method: 'momo', amount: 8183 },
    ]);

    await reloadProducts();
    expect((await prod('prd_jollof')).stockQty).toBe(jollofBeforeRefund + 2);
    expect((await prod('prd_mojito')).stockQty).toBe(mojitoBeforeRefund + 1);
    expect((await listSales()).find((s) => s.id === saleId)?.status).toBe('refunded');
    expect((await listShifts()).find((s) => s.id === shiftId)?.status).toBe('open');

    const audit = await listAudit();
    expect(audit.some((a) => a.action === 'refund' && a.details?.receiptNo === receiptNo && a.actorName === 'Robert (Owner)')).toBe(true);

    const after = summarizeSales(await listSales(), await listRefunds());
    expect(after.grossSales).toBe(before.grossSales);
    expect(after.netSales).toBe(before.netSales - 20183);
    expect(after.refundTotal).toBe(20183);
    expect(after.refundCount).toBe(1);

    await expect(refundSale(saleId, admin, 'again', 'void')).rejects.toThrow(/already refunded/i);
  });

  it('voids a cash sale and restores its stock', async () => {
    const beer = await prod('prd_club');
    const before = beer.stockQty;
    const beerTotal = computeTotals([line(beer, 3)], null, 1500).total; // 7500 + 1125 tax = 8625
    expect(beerTotal).toBe(8625);
    const sale = await completeSale({
      clientOrderId: 'test-void-1',
      lines: [line(beer, 3)],
      cartDiscount: null,
      orderMode: 'takeaway',
      payments: [{ method: 'cash', amount: beerTotal, tendered: 10000 }],
      actor: cashier,
    });
    expect(sale.changeDue).toBe(1375);
    await reloadProducts();
    expect((await prod('prd_club')).stockQty).toBe(before - 3);
    const v = await refundSale(sale.id, admin, 'Wrong order', 'void');
    expect(v.kind).toBe('void');
    await reloadProducts();
    expect((await prod('prd_club')).stockQty).toBe(before);
    expect((await listSales()).find((s) => s.id === sale.id)?.status).toBe('voided');
    expect((await listAudit()).some((a) => a.action === 'void' && a.details?.receiptNo === sale.receiptNo)).toBe(true);
  });
});

describe('held orders (tables, park, merge, split)', () => {
  it('parks a table tab, resumes it into a sale and removes it from held orders', async () => {
    const jollof = await prod('prd_jollof');
    const coke = await prod('prd_coke');
    const held = await saveHeldOrder(
      { label: 'Table 3', orderMode: 'dine_in', tableNo: '3', customerName: '', customerPhone: '', customerAddress: '', lines: [line(jollof, 1), line(coke, 2)], cartDiscount: null },
      cashier
    );
    expect((await listHeldOrders()).map((h) => h.id)).toContain(held.id);
    const lines = held.lines;
    const totals = computeTotals(lines, null, 1500);
    const sale = await completeSale({
      clientOrderId: 'test-held-1',
      lines,
      cartDiscount: null,
      orderMode: 'dine_in',
      tableNo: held.tableNo,
      payments: [{ method: 'cash', amount: totals.total, tendered: totals.total }],
      heldOrderId: held.id,
      actor: cashier,
    });
    expect(sale.heldOrderId).toBe(held.id);
    expect(sale.orderMode).toBe('dine_in');
    expect((await listHeldOrders()).map((h) => h.id)).not.toContain(held.id);
  });

  it('merges and splits held bills', async () => {
    const [jollof, coke, wings] = [await prod('prd_jollof'), await prod('prd_coke'), await prod('prd_wings')];
    const mk = (label: string, tableNo: string, lines: CartLine[]) =>
      saveHeldOrder({ label, orderMode: 'dine_in', tableNo, customerName: '', customerPhone: '', customerAddress: '', lines, cartDiscount: null }, cashier);
    const a = await mk('Table 1', '1', [line(jollof, 1)]);
    const b = await mk('Table 2', '2', [line(coke, 2)]);
    const merged = await mergeHeldOrders(a.id, b.id, cashier);
    expect(merged.lines).toHaveLength(2);
    expect(merged.label).toBe('Table 1 + Table 2');
    let held = await listHeldOrders();
    expect(held.map((h) => h.id)).not.toContain(b.id);

    const wingsLine = line(wings, 1);
    const tab = await mk('Table 5', '5', [line(jollof, 1), wingsLine]);
    const { original, split } = await splitHeldOrder(tab.id, [wingsLine.lineId], cashier);
    expect(split.lines).toHaveLength(1);
    expect(split.lines[0].productId).toBe('prd_wings');
    expect(split.label).toBe('Table 5 (split)');
    expect(original?.lines).toHaveLength(1);
    held = await listHeldOrders();
    expect(held.map((h) => h.id)).toEqual(expect.arrayContaining([tab.id, split.id]));
    await expect(splitHeldOrder(tab.id, ['missing'], cashier)).rejects.toThrow(/not in this order/i);
  });
});

describe('shift cash drawer and Z-report', () => {
  let shiftId = '';
  let counted = 0;
  let expected = 0;

  it('records cash drops and paid outs with reasons', async () => {
    const open = await getOpenShift();
    shiftId = open!.id;
    await addCashMovement(shiftId, 'drop', 5000, 'Drop to safe', cashier);
    await addCashMovement(shiftId, 'payout', 1500, 'Ice delivery', cashier);
    await expect(addCashMovement(shiftId, 'payout', 1000, '  ', cashier)).rejects.toThrow(/reason/i);
    await expect(addCashMovement(shiftId, 'drop', 0, 'zero', cashier)).rejects.toThrow(/more than zero/i);
    // Back-to-back cash sale and a card sale inside this shift
    const kelewele = await prod('prd_kelewele');
    const water = await prod('prd_water');
    const t1 = computeTotals([line(kelewele, 2)], null, 1500); // 5000 + 750 = 5750
    await completeSale({
      clientOrderId: 'shift-cash-1',
      lines: [line(kelewele, 2)],
      cartDiscount: null,
      orderMode: 'takeaway',
      payments: [{ method: 'cash', amount: t1.total, tendered: 10000 }],
      actor: cashier,
    });
    const t2 = computeTotals([line(water, 1)], null, 1500); // 800 + 120 = 920
    await completeSale({
      clientOrderId: 'shift-card-1',
      lines: [line(water, 1)],
      cartDiscount: null,
      orderMode: 'delivery',
      customerName: 'Esi',
      customerPhone: '0200000000',
      customerAddress: 'Osu',
      payments: [{ method: 'card', amount: t2.total, reference: 'POS-1' }],
      actor: cashier,
    });
  });

  it('computes expected cash and over/short exactly to the pesewa and closes the shift', async () => {
    const data = await getShiftData(shiftId);
    expect(data).not.toBeNull();
    const { sales, refunds, movements, shift } = data!;
    expect(shift.openingFloat).toBe(20000);
    // Sales in shift: the refunded split sale (20183: cash 12000, momo 8183), the voided cash sale (8625),
    // the resumed table tab (10925 cash), cash kelewele (5750), card water (920).
    const cashSales = sales.reduce((a, s) => a + s.payments.filter((p) => p.method === 'cash').reduce((x, p) => x + p.amount, 0), 0);
    const cashRefunds = refunds.reduce((a, r) => a + r.payments.filter((p) => p.method === 'cash').reduce((x, p) => x + p.amount, 0), 0);
    expect(cashSales).toBe(12000 + 8625 + 10925 + 5750);
    expect(cashSales).toBe(37300);
    // Refunds plus the voided cash sale are both reversals in this shift: 12000 + 8625.
    expect(cashRefunds).toBe(20625);
    expect(movements).toHaveLength(2);
    expected = 20000 + cashSales - cashRefunds - 5000 - 1500;
    expect(expected).toBe(30175);

    const preview = await previewZReport(shiftId, 0, 'guided');
    expect(preview!.expectedCash).toBe(expected);
    expect(preview!.netByMethod.cash).toBe(16675);
    expect(preview!.netByMethod.momo).toBe(0); // 8183 in, 8183 refunded
    expect(preview!.netByMethod.card).toBe(920);
    expect(preview!.refundTotal).toBe(20183 + 8625);
    expect(preview!.saleCount).toBe(5);
    expect(preview!.refundCount).toBe(2);

    counted = expected + 250; // cashier is 2.50 GHS over
    const z = await closeShift(shiftId, counted, 'guided', cashier);
    expect(z.expectedCash).toBe(expected);
    expect(z.countedCash).toBe(counted);
    expect(z.overShort).toBe(250);
    expect(z.netTotal).toBe(z.grossTotal - z.refundTotal);
    expect(z.netTotal).toBe(z.netByMethod.cash + z.netByMethod.momo + z.netByMethod.card + z.netByMethod.bank);
    expect(z.taxTotal).toBe(sales.reduce((a, s) => a + s.taxAmount, 0));
    expect(z.openingFloat).toBe(20000);

    const stored = (await listShifts()).find((s) => s.id === shiftId)!;
    expect(stored.status).toBe('closed');
    expect(stored.zReport).toEqual(z);
    expect(await getOpenShift()).toBeUndefined();
    await expect(closeShift(shiftId, 0, 'blind', admin)).rejects.toThrow(/already closed/i);
    await expect(addCashMovement(shiftId, 'drop', 100, 'late', cashier)).rejects.toThrow(/closed/i);

    // No open shift means new sales are allowed but not attached to any shift.
    const sale = await completeSale({
      clientOrderId: 'no-shift-1',
      lines: [line(await prod('prd_sauce'), 1)],
      cartDiscount: null,
      orderMode: 'takeaway',
      payments: [{ method: 'cash', amount: 575, tendered: 1000 }],
      actor: cashier,
    });
    expect(sale.shiftId).toBeNull();
  });

  it('logs a shift override when a manager closes another user\'s shift', async () => {
    const manager: Actor = { id: 'usr_manager', name: 'Ama Mensah', role: 'manager' };
    const s = await openShift(10000, cashier);
    const z = await closeShift(s.id, 10000, 'blind', manager);
    expect(z.overShort).toBe(0);
    const audit = await listAudit();
    expect(audit.some((a) => a.action === 'shift_override' && a.details?.shiftId === s.id && a.actorName === 'Ama Mensah')).toBe(true);
  });
});

describe('inventory management', () => {
  it('adjusts stock with reason logs, restores on spoilage limits and audits price edits', async () => {
    const before = (await prod('prd_wings')).stockQty;
    const afterRestock = await adjustStock('prd_wings', { type: 'restock', qty: 12, reason: 'Supplier delivery' }, admin);
    expect(afterRestock.stockQty).toBe(before + 12);
    const afterSpoilage = await adjustStock('prd_wings', { type: 'spoilage', qty: 2, reason: 'Dropped tray' }, admin);
    expect(afterSpoilage.stockQty).toBe(before + 10);
    const counted = await adjustStock('prd_wings', { type: 'count', qty: 40, reason: 'Month-end count' }, admin);
    expect(counted.stockQty).toBe(40);
    await expect(adjustStock('prd_wings', { type: 'spoilage', qty: 100, reason: 'Too many' }, admin)).rejects.toThrow(/Cannot remove/);
    await expect(adjustStock('prd_wings', { type: 'restock', qty: 5, reason: '' }, admin)).rejects.toThrow(/reason/i);

    const { listStockAdjustments } = await import('../src/db/repo');
    const adjs = await listStockAdjustments(50);
    expect(adjs.filter((a) => a.productId === 'prd_wings' && a.reason === 'Supplier delivery')[0]).toMatchObject({ qtyChange: 12, type: 'restock', byName: 'Robert (Owner)' });

    const updated = await updateProduct('prd_wings', { price: 9000, costPrice: 4000 }, admin);
    expect(updated.price).toBe(9000);
    const audit = await listAudit();
    const priceAudit = audit.find((a) => a.action === 'price_edit' && a.details?.productId === 'prd_wings');
    expect(priceAudit).toBeDefined();
    expect(priceAudit!.details).toMatchObject({ oldPrice: 8500, newPrice: 9000, oldCost: 3800, newCost: 4000 });
    await reloadProducts();
  });

  it('creates products, edits categories and protects categories that still have products', async () => {
    const created = await createProduct(
      {
        name: 'Sobolo (500ml)',
        categoryId: 'cat_drinks',
        price: 1500,
        costPrice: 500,
        sku: 'DRK-099',
        barcode: '',
        trackStock: true,
        stockQty: 20,
        lowStockThreshold: 5,
        modifierIds: ['mod_no_ice'],
        emoji: '🥤',
        active: true,
      },
      admin
    );
    expect(created.id).toBeTruthy();
    await expect(createProduct({ ...created, id: undefined as never, name: 'Bad', price: -1 } as never, admin)).rejects.toThrow(/Price/i);

    const cat = await putCategory({ name: 'Bitters & Mixers' }, admin);
    expect(cat.name).toBe('Bitters & Mixers');
    const emptyCat = await putCategory({ name: 'Empty Cat' }, admin);
    await deleteCategory(emptyCat.id, admin);
    await expect(deleteCategory('cat_food', admin)).rejects.toThrow(/product/i);
    await reloadProducts();
  });
});

describe('settings, backup, restore and factory reset', () => {
  it('saves business profile changes and keeps defaults for missing keys', async () => {
    const saved = await saveSettings({ footer: 'Medaase! Drink responsibly.', paystack: { mode: 'test', publicKey: '' } }, admin);
    expect(saved.footer).toBe('Medaase! Drink responsibly.');
    expect(saved.businessName).toBe('My Business');
    expect(saved.address).toBe('');
    expect(saved.phone).toBe('');
    expect(saved.paystack.mode).toBe('test');
    const settings = await getSettings();
    expect(settings.footer).toBe('Medaase! Drink responsibly.');
    const audit = await listAudit();
    expect(audit.some((a) => a.action === 'settings_update')).toBe(true);
  });

  it('exports valid CSV files that parse back with expected totals', async () => {
    const sales = await listSales();
    const refunds = await listRefunds();
    const parsedSales = Papa.parse<Record<string, string>>(buildSalesCsv(sales, refunds), { header: true, skipEmptyLines: true });
    expect(parsedSales.errors).toEqual([]);
    expect(parsedSales.meta.fields).toContain('receipt_no');
    expect(parsedSales.meta.fields).toContain('total');
    expect(parsedSales.data).toHaveLength(sales.length + refunds.length);
    const netFromCsv = parsedSales.data.reduce((a, r) => a + Math.round(Number(r.total) * 100), 0);
    const summary = summarizeSales(sales, refunds);
    expect(netFromCsv).toBe(summary.netSales);

    const productsNow = await listProducts();
    const cats = await listCategories();
    const parsedInv = Papa.parse<Record<string, string>>(buildInventoryCsv(productsNow, cats), { header: true, skipEmptyLines: true });
    expect(parsedInv.errors).toEqual([]);
    expect(parsedInv.data).toHaveLength(productsNow.length);
    const wingsRow = parsedInv.data.find((r) => r.sku === 'FOD-004')!;
    expect(wingsRow.category).toBe('Food');
    expect(wingsRow.price).toBe('90.00');
    expect(wingsRow.cost_price).toBe('40.00');

    const shifts = await listShifts();
    const parsedShifts = Papa.parse<Record<string, string>>(buildShiftsCsv(shifts), { header: true, skipEmptyLines: true });
    expect(parsedShifts.errors).toEqual([]);
    expect(parsedShifts.data).toHaveLength(shifts.length);
    const closed = parsedShifts.data.find((r) => r.shift_id === shifts.find((s) => s.status === 'closed' && s.zReport?.overShort === 250)?.id);
    expect(closed).toBeDefined();
    expect(closed!.over_short).toBe('2.50');
  });

  it('exports a JSON backup, resets to factory data, restores the backup and rejects invalid files', async () => {
    const backup = await exportBackup();
    const json = backupToJson(backup);
    expect(backup.app).toBe('Point of Sale');
    expect(backup.data.sales.length).toBeGreaterThan(0);
    expect(backup.data.users).toHaveLength(3);
    expect(() => parseBackup('not json')).toThrow(/valid JSON/i);
    expect(() => parseBackup(JSON.stringify({ app: 'Other', data: {} }))).toThrow(/not created by/i);
    expect(() => parseBackup(JSON.stringify({ app: 'Point of Sale', data: { settings: [] } }))).toThrow(/missing/i);

    const salesBefore = backup.data.sales.length;
    const productsBefore = backup.data.products.reduce((a, p) => ({ ...a, [p.id]: p.stockQty }), {} as Record<string, number>);
    const parsedJson = JSON.parse(json);
    expect(parsedJson.data.sales).toHaveLength(salesBefore);

    await factoryReset(admin);
    expect((await listSales()).length).toBeGreaterThan(0); // reseeded
    expect((await listSales()).length).not.toBe(salesBefore);
    expect((await getSettings()).footer).toBe('Thank you for visiting! Come back soon.');
    expect((await listAudit()).some((a) => a.action === 'factory_reset')).toBe(true);

    await restoreBackup(json, admin);
    expect((await listSales()).length).toBe(salesBefore);
    const restoredProducts = await listProducts();
    for (const p of restoredProducts) {
      expect(p.stockQty).toBe(productsBefore[p.id]);
    }
    expect((await getSettings()).footer).toBe('Medaase! Drink responsibly.');
    expect((await listAudit()).some((a) => a.action === 'restore')).toBe(true);
    await reloadProducts();
  });
});
