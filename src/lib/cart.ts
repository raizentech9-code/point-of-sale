import type { CartLine, CartModifier, CartTotals, Discount, Product } from '../types';
import { basisPointsOf, percentOf } from './money';

export function newId(prefix = ''): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  return `${prefix}${Date.now().toString(36)}${rand}`;
}

export function modifierTotal(modifiers: CartModifier[]): number {
  return modifiers.reduce((acc, m) => acc + m.priceDelta, 0);
}

/** Effective unit price including modifiers. */
export function lineUnitPrice(line: Pick<CartLine, 'unitPrice' | 'modifiers'>): number {
  return Math.max(0, line.unitPrice + modifierTotal(line.modifiers));
}

/** Gross line value before any line discount. */
export function lineGross(line: Pick<CartLine, 'unitPrice' | 'modifiers' | 'qty'>): number {
  return lineUnitPrice(line) * line.qty;
}

/** Discount value for a raw amount, clamped to the amount. */
export function discountAmount(amount: number, discount: Discount | null | undefined): number {
  if (!discount || amount <= 0) return 0;
  let value = 0;
  if (discount.type === 'percent') {
    const pct = Math.min(100, Math.max(0, discount.value));
    value = percentOf(amount, pct);
  } else {
    value = Math.round(discount.value);
  }
  return Math.min(amount, Math.max(0, value));
}

export function lineDiscountValue(line: CartLine): number {
  return discountAmount(lineGross(line), line.discount);
}

export function lineTotal(line: CartLine): number {
  return Math.max(0, lineGross(line) - lineDiscountValue(line));
}

export function computeTotals(lines: CartLine[], cartDiscount: Discount | null, taxRateBp: number): CartTotals {
  let subtotal = 0;
  let lineDiscountTotal = 0;
  let itemCount = 0;
  let cogs = 0;
  for (const line of lines) {
    const gross = lineGross(line);
    const disc = discountAmount(gross, line.discount);
    subtotal += gross - disc;
    lineDiscountTotal += disc;
    itemCount += line.qty;
    cogs += line.costPrice * line.qty;
  }
  const cartDiscountAmount = discountAmount(subtotal, cartDiscount);
  const taxable = Math.max(0, subtotal - cartDiscountAmount);
  const taxAmount = basisPointsOf(taxable, taxRateBp);
  const total = taxable + taxAmount;
  return { subtotal, lineDiscountTotal, cartDiscountAmount, taxable, taxAmount, total, itemCount, cogs };
}

export function cartLineFromProduct(product: Product, modifiers: CartModifier[] = [], note = '', qty = 1): CartLine {
  return {
    lineId: newId('ln_'),
    productId: product.id,
    name: product.name,
    categoryId: product.categoryId,
    unitPrice: product.price,
    costPrice: product.costPrice,
    qty: Math.max(1, qty),
    modifiers,
    note,
    discount: null,
  };
}

/** Add a product to the cart. Identical plain lines merge into one, customised lines stay separate. */
export function addLineToCart(lines: CartLine[], product: Product, qty = 1): CartLine[] {
  const idx = lines.findIndex(
    (l) => l.productId === product.id && l.modifiers.length === 0 && l.note === '' && l.discount === null
  );
  if (idx >= 0) {
    return lines.map((l, i) => (i === idx ? { ...l, qty: Math.min(999, l.qty + qty) } : l));
  }
  return [...lines, cartLineFromProduct(product, [], '', qty)];
}

export function setLineQty(lines: CartLine[], lineId: string, qty: number): CartLine[] {
  if (qty <= 0) return lines.filter((l) => l.lineId !== lineId);
  return lines.map((l) => (l.lineId === lineId ? { ...l, qty: Math.min(999, Math.round(qty)) } : l));
}

export function removeLine(lines: CartLine[], lineId: string): CartLine[] {
  return lines.filter((l) => l.lineId !== lineId);
}

/** Merge two carts. Identical plain lines are combined, everything else is kept as separate lines. */
export function mergeLines(a: CartLine[], b: CartLine[]): CartLine[] {
  let result = [...a];
  for (const line of b) {
    const idx = result.findIndex(
      (l) =>
        l.productId === line.productId &&
        l.modifiers.length === 0 &&
        line.modifiers.length === 0 &&
        l.note === '' &&
        line.note === '' &&
        l.discount === null &&
        line.discount === null &&
        l.unitPrice === line.unitPrice
    );
    if (idx >= 0) {
      result = result.map((l, i) => (i === idx ? { ...l, qty: Math.min(999, l.qty + line.qty) } : l));
    } else {
      result.push({ ...line, lineId: newId('ln_') });
    }
  }
  return result;
}

export function describeDiscount(discount: Discount | null | undefined): string {
  if (!discount) return 'None';
  if (discount.type === 'percent') return `${discount.value}%`;
  return `₵${(discount.value / 100).toFixed(2)}`;
}

/** Validate a discount input. Returns an error message or null when valid. */
export function validateDiscount(type: 'percent' | 'fixed', raw: string): string | null {
  const value = Number(raw);
  if (raw.trim() === '' || Number.isNaN(value) || value < 0) return 'Enter a valid discount';
  if (type === 'percent' && value > 100) return 'Percent discount cannot be more than 100';
  return null;
}
