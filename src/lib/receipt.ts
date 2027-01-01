import type { PaymentMethod, Sale, Settings } from '../types';
import { formatMoney, toMajorString } from './money';
import { formatDateTime } from './dates';

export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  momo: 'MTN MoMo',
  card: 'Card',
  bank: 'Bank transfer',
};

export const ORDER_MODE_LABEL: Record<string, string> = {
  dine_in: 'Dine-in',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

export function orderReference(sale: Pick<Sale, 'orderMode' | 'tableNo' | 'customerName'>): string {
  if (sale.orderMode === 'dine_in' && sale.tableNo) return `Table ${sale.tableNo}`;
  if (sale.orderMode === 'delivery' && sale.customerName) return `Delivery - ${sale.customerName}`;
  return ORDER_MODE_LABEL[sale.orderMode] ?? sale.orderMode;
}

/** Receipt number for the next sale from a counter value (1 -> POS-000001). */
export function formatReceiptNo(counter: number): string {
  return `POS-${String(counter).padStart(6, '0')}`;
}

/** Short plain-text receipt for WhatsApp / SMS sharing. */
export function receiptSummary(sale: Sale, settings: Pick<Settings, 'businessName' | 'phone' | 'currencySymbol' | 'footer'>): string {
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);
  const lines: string[] = [];
  lines.push(`*${settings.businessName}*`);
  lines.push(`Receipt ${sale.receiptNo}`);
  lines.push(formatDateTime(sale.createdAt));
  lines.push(`Cashier: ${sale.cashierName}`);
  lines.push(`Order: ${orderReference(sale)}`);
  lines.push('--------------------------------');
  for (const item of sale.items) {
    const mods = item.modifiers.length ? ` (+${item.modifiers.map((x) => x.name).join(', ')})` : '';
    lines.push(`${item.qty} x ${item.name}${mods}`);
    lines.push(`   ${m(item.lineTotal)}`);
    if (item.note) lines.push(`   Note: ${item.note}`);
  }
  lines.push('--------------------------------');
  lines.push(`Subtotal: ${m(sale.subtotal)}`);
  if (sale.lineDiscountTotal + sale.cartDiscountAmount > 0) {
    lines.push(`Discount: -${m(sale.lineDiscountTotal + sale.cartDiscountAmount)}`);
  }
  lines.push(`Tax: ${m(sale.taxAmount)}`);
  lines.push(`*TOTAL: ${m(sale.total)}*`);
  for (const p of sale.payments) {
    const extra = p.method === 'momo' && p.momoPhone ? ` (${p.momoPhone}${p.momoRef ? `, ref ${p.momoRef}` : ''})` : '';
    lines.push(`${PAYMENT_LABEL[p.method]}: ${m(p.amount)}${extra}${p.momoStatus === 'pending' ? ' [PENDING]' : ''}`);
  }
  if (sale.changeDue > 0) lines.push(`Change: ${m(sale.changeDue)}`);
  if (sale.status !== 'completed') lines.push(`STATUS: ${sale.status.toUpperCase()}`);
  lines.push('--------------------------------');
  if (settings.footer) lines.push(settings.footer);
  if (settings.phone) lines.push(`Tel: ${settings.phone}`);
  return lines.join('\n');
}

/** Plain CSV-ish receipt text used by "Save PDF" fallback (opened in a print dialog set to Save as PDF). */
export function receiptExportText(sale: Sale, settings: Pick<Settings, 'businessName' | 'currencySymbol'>): string {
  const sym = settings.currencySymbol || '₵';
  return [
    settings.businessName,
    `Receipt: ${sale.receiptNo}`,
    `Date: ${formatDateTime(sale.createdAt)}`,
    `Cashier: ${sale.cashierName}`,
    `Order: ${orderReference(sale)}`,
    ...sale.items.map(
      (i) =>
        `${i.qty} x ${i.name}${i.modifiers.length ? ' (' + i.modifiers.map((x) => x.name).join(', ') + ')' : ''} = ${sym}${toMajorString(i.lineTotal)}`
    ),
    `Subtotal: ${sym}${toMajorString(sale.subtotal)}`,
    `Discount: ${sym}${toMajorString(sale.lineDiscountTotal + sale.cartDiscountAmount)}`,
    `Tax: ${sym}${toMajorString(sale.taxAmount)}`,
    `Total: ${sym}${toMajorString(sale.total)}`,
  ].join('\n');
}
