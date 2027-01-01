import type { Category, Product, Refund, Sale, Shift } from '../types';
import { toCsv } from './csv';
import { toMajorString } from './money';
import { dateKey, formatDateTime } from './dates';
import { PAYMENT_LABEL, orderReference } from './receipt';

function itemsSummary(items: Sale['items']): string {
  return items
    .map((i) => {
      const mods = i.modifiers.length ? ` (${i.modifiers.map((m) => m.name).join(', ')})` : '';
      const note = i.note ? ` [note: ${i.note}]` : '';
      return `${i.qty} x ${i.name}${mods}${note}`;
    })
    .join('; ');
}

function methodAmount(sale: Sale, method: string): number {
  return sale.payments.filter((p) => p.method === method).reduce((a, p) => a + p.amount, 0);
}

/** Sales export: one row per sale plus one negative row per refund/void, so the total column sums to net sales. */
export function buildSalesCsv(sales: Sale[], refunds: Refund[]): string {
  const headers = [
    'type',
    'receipt_no',
    'datetime',
    'cashier',
    'status',
    'order_mode',
    'table_or_ref',
    'customer',
    'items',
    'qty',
    'subtotal',
    'discount',
    'tax',
    'total',
    'cogs',
    'cash',
    'momo',
    'card',
    'bank',
    'change',
    'momo_status',
    'momo_refs',
  ];
  const rows: Array<Array<unknown>> = [];
  const sorted = [...sales].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const s of sorted) {
    rows.push([
      'sale',
      s.receiptNo,
      s.createdAt,
      s.cashierName,
      s.status,
      s.orderMode,
      orderReference(s),
      s.customerName,
      itemsSummary(s.items),
      s.items.reduce((a, i) => a + i.qty, 0),
      toMajorString(s.subtotal),
      toMajorString(s.lineDiscountTotal + s.cartDiscountAmount),
      toMajorString(s.taxAmount),
      toMajorString(s.total),
      toMajorString(s.cogs),
      toMajorString(methodAmount(s, 'cash')),
      toMajorString(methodAmount(s, 'momo')),
      toMajorString(methodAmount(s, 'card')),
      toMajorString(methodAmount(s, 'bank')),
      toMajorString(s.payments.reduce((a, p) => a + (p.change ?? 0), 0)),
      s.payments
        .filter((p) => p.method === 'momo')
        .map((p) => p.momoStatus ?? '')
        .join('|'),
      s.payments
        .filter((p) => p.method === 'momo')
        .map((p) => `${p.momoRef ?? ''}${p.momoPhone ? `@${p.momoPhone}` : ''}`)
        .join('|'),
    ]);
  }
  const sortedRefunds = [...refunds].sort((a, b) => a.at.localeCompare(b.at));
  for (const r of sortedRefunds) {
    const amountOf = (m: string) => r.payments.filter((p) => p.method === m).reduce((a, p) => a + p.amount, 0);
    rows.push([
      r.kind,
      r.receiptNo,
      r.at,
      r.byName,
      `reversed: ${r.reason}`,
      '',
      '',
      '',
      itemsSummary(r.items),
      r.items.reduce((a, i) => a + i.qty, 0),
      toMajorString(-(r.amount - r.taxAmount)),
      toMajorString(0),
      toMajorString(-r.taxAmount),
      toMajorString(-r.amount),
      toMajorString(-r.cogs),
      toMajorString(-amountOf('cash')),
      toMajorString(-amountOf('momo')),
      toMajorString(-amountOf('card')),
      toMajorString(-amountOf('bank')),
      toMajorString(0),
      '',
      '',
    ]);
  }
  return toCsv(headers, rows);
}

export function buildInventoryCsv(products: Product[], categories: Category[]): string {
  const headers = [
    'sku',
    'barcode',
    'name',
    'category',
    'price',
    'cost_price',
    'stock_qty',
    'low_stock_level',
    'track_stock',
    'low_stock',
    'active',
    'margin',
  ];
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const rows = [...products]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => [
      p.sku,
      p.barcode,
      p.name,
      catName.get(p.categoryId) ?? '',
      toMajorString(p.price),
      toMajorString(p.costPrice),
      p.trackStock ? p.stockQty : '',
      p.lowStockThreshold,
      p.trackStock ? 'yes' : 'no',
      p.trackStock && p.stockQty <= p.lowStockThreshold ? 'yes' : 'no',
      p.active ? 'yes' : 'no',
      toMajorString(p.price - p.costPrice),
    ]);
  return toCsv(headers, rows);
}

export function buildShiftsCsv(shifts: Shift[], userNames: Map<string, string> = new Map()): string {
  const headers = [
    'shift_id',
    'opened_at',
    'opened_by',
    'opening_float',
    'closed_at',
    'closed_by',
    'status',
    'sale_count',
    'refund_count',
    'gross_sales',
    'refunds',
    'net_sales',
    'cash_net',
    'momo_net',
    'card_net',
    'bank_net',
    'drops',
    'payouts',
    'expected_cash',
    'counted_cash',
    'over_short',
    'opened_by_id',
  ];
  const rows = [...shifts]
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt))
    .map((s) => {
      const z = s.zReport;
      return [
        s.id,
        s.openedAt,
        s.openedByName,
        toMajorString(s.openingFloat),
        s.closedAt ?? '',
        s.closedByName ?? '',
        s.status,
        z?.saleCount ?? '',
        z?.refundCount ?? '',
        z ? toMajorString(z.grossTotal) : '',
        z ? toMajorString(z.refundTotal) : '',
        z ? toMajorString(z.netTotal) : '',
        z ? toMajorString(z.netByMethod.cash) : '',
        z ? toMajorString(z.netByMethod.momo) : '',
        z ? toMajorString(z.netByMethod.card) : '',
        z ? toMajorString(z.netByMethod.bank) : '',
        z ? toMajorString(z.dropsTotal) : '',
        z ? toMajorString(z.payoutsTotal) : '',
        z ? toMajorString(z.expectedCash) : '',
        z ? toMajorString(z.countedCash) : '',
        z ? toMajorString(z.overShort) : '',
        userNames.get(s.openedById) ?? '',
      ];
    });
  return toCsv(headers, rows);
}

export function exportFilename(kind: string, rangeLabel: string, ext: string): string {
  const stamp = `${dateKey(new Date())}_${String(new Date().getHours()).padStart(2, '0')}${String(new Date().getMinutes()).padStart(2, '0')}`;
  const safe = rangeLabel.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'all';
  return `point-of-sale-${kind}-${safe}-${stamp}.${ext}`;
}

export function backupFilename(): string {
  const d = new Date();
  return `point-of-sale-backup-${dateKey(d)}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`;
}

export { formatDateTime, PAYMENT_LABEL };
