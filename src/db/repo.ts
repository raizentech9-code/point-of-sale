import { getDb } from './db';
import { buildZReport, type ZReportInput } from './auditCore';
import { computeTotals, mergeLines, newId } from '../lib/cart';
import { formatMoney } from '../lib/money';
import { formatReceiptNo } from '../lib/receipt';
import { hashPin, isValidPin, randomSalt } from '../lib/hash';
import type {
  AuditRecord,
  CashMovement,
  CartLine,
  Category,
  Discount,
  HeldOrder,
  Modifier,
  OrderMode,
  Payment,
  Product,
  Refund,
  Sale,
  SaleItem,
  Settings,
  Shift,
  StockAdjustment,
  User,
  ZReport,
} from '../types';

export interface Actor {
  id: string;
  name: string;
  role: User['role'] | 'system';
}

export class RepoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RepoError';
  }
}

export const DEFAULT_SETTINGS: Settings = {
  id: 'app',
  businessName: 'My Business',
  phone: '',
  address: '',
  currencySymbol: '₵',
  taxRateBp: 1500,
  footer: 'Thank you for visiting! Come back soon.',
  logoDataUrl: '',
  receiptWidth: 80,
  lowStockDefault: 10,
  paystack: { mode: 'manual', publicKey: '' },
  theme: 'dark',
};

function nowIso(): string {
  return new Date().toISOString();
}

function makeAudit(actor: Actor, action: string, summary: string, details?: Record<string, unknown>): AuditRecord {
  return {
    id: newId('aud_'),
    at: nowIso(),
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action,
    summary,
    details,
  };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getSettings(): Promise<Settings> {
  const db = await getDb();
  const stored = await db.get('settings', 'app');
  return stored ?? { ...DEFAULT_SETTINGS };
}

export async function saveSettings(patch: Partial<Settings>, actor?: Actor): Promise<Settings> {
  const db = await getDb();
  const tx = db.transaction(['settings', 'audit'], 'readwrite');
  const current = (await tx.objectStore('settings').get('app')) ?? { ...DEFAULT_SETTINGS };
  const next: Settings = { ...current, ...patch, id: 'app' };
  await tx.objectStore('settings').put(next);
  if (actor) {
    await tx.objectStore('audit').put(
      makeAudit(actor, 'settings_update', `${actor.name} updated settings`, {
        keys: Object.keys(patch).filter((k) => k !== 'id' && k !== 'theme'),
      })
    );
  }
  await tx.done;
  return next;
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function listCategories(): Promise<Category[]> {
  const db = await getDb();
  const all = await db.getAll('categories');
  return all.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

export async function putCategory(
  input: { id?: string; name: string; color?: string; sort?: number },
  actor: Actor
): Promise<Category> {
  const name = input.name.trim();
  if (!name) throw new RepoError('Category name is required');
  const db = await getDb();
  const tx = db.transaction(['categories', 'audit'], 'readwrite');
  const store = tx.objectStore('categories');
  try {
    const existing = input.id ? await store.get(input.id) : undefined;
    if (existing) {
      const next: Category = { ...existing, name, color: input.color ?? existing.color, sort: input.sort ?? existing.sort };
      await store.put(next);
      await tx.objectStore('audit').put(makeAudit(actor, 'category_edit', `${actor.name} renamed category to "${name}"`));
      await tx.done;
      return next;
    }
    const all = await store.getAll();
    const next: Category = {
      id: input.id ?? newId('cat_'),
      name,
      color: input.color ?? '#f5b83d',
      sort: input.sort ?? all.length,
    };
    await store.put(next);
    await tx.objectStore('audit').put(makeAudit(actor, 'category_edit', `${actor.name} created category "${name}"`));
    await tx.done;
    return next;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

export async function deleteCategory(id: string, actor: Actor): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['categories', 'products', 'audit'], 'readwrite');
  try {
    const cat = await tx.objectStore('categories').get(id);
    if (!cat) throw new RepoError('Category not found');
    const products = await tx.objectStore('products').index('byCategory').getAll(id);
    if (products.length > 0) {
      throw new RepoError(`Move or delete the ${products.length} product(s) in "${cat.name}" first.`);
    }
    await tx.objectStore('categories').delete(id);
    await tx.objectStore('audit').put(makeAudit(actor, 'category_edit', `${actor.name} deleted category "${cat.name}"`));
    await tx.done;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Modifiers
// ---------------------------------------------------------------------------

export async function listModifiers(): Promise<Modifier[]> {
  const db = await getDb();
  const all = await db.getAll('modifiers');
  return all.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}

export async function putModifier(
  input: { id?: string; name: string; priceDelta: number; group: string },
  actor: Actor
): Promise<Modifier> {
  const name = input.name.trim();
  if (!name) throw new RepoError('Modifier name is required');
  if (!Number.isFinite(input.priceDelta)) throw new RepoError('Modifier price must be a number');
  const db = await getDb();
  const tx = db.transaction(['modifiers', 'audit'], 'readwrite');
  const store = tx.objectStore('modifiers');
  const existing = input.id ? await store.get(input.id) : undefined;
  const next: Modifier = {
    id: existing?.id ?? input.id ?? newId('mod_'),
    name,
    priceDelta: Math.round(input.priceDelta),
    group: input.group.trim() || 'Extras',
  };
  await store.put(next);
  await tx.objectStore('audit').put(
    makeAudit(actor, 'modifier_edit', `${actor.name} ${existing ? 'updated' : 'created'} modifier "${name}"`)
  );
  await tx.done;
  return next;
}

export async function deleteModifier(id: string, actor: Actor): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['modifiers', 'products', 'audit'], 'readwrite');
  const mod = await tx.objectStore('modifiers').get(id);
  if (!mod) throw new RepoError('Modifier not found');
  const products = await tx.objectStore('products').getAll();
  for (const p of products) {
    if (p.modifierIds.includes(id)) {
      await tx.objectStore('products').put({ ...p, modifierIds: p.modifierIds.filter((m) => m !== id) });
    }
  }
  await tx.objectStore('modifiers').delete(id);
  await tx.objectStore('audit').put(makeAudit(actor, 'modifier_edit', `${actor.name} deleted modifier "${mod.name}"`));
  await tx.done;
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

export async function listProducts(): Promise<Product[]> {
  const db = await getDb();
  const all = await db.getAll('products');
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getProduct(id: string): Promise<Product | undefined> {
  const db = await getDb();
  return db.get('products', id);
}

export type ProductInput = Omit<Product, 'id' | 'createdAt' | 'updatedAt'>;

function validateProduct(input: ProductInput): void {
  if (!input.name.trim()) throw new RepoError('Product name is required');
  if (!input.categoryId) throw new RepoError('Category is required');
  if (!Number.isInteger(input.price) || input.price < 0) throw new RepoError('Price must be zero or more');
  if (!Number.isInteger(input.costPrice) || input.costPrice < 0) throw new RepoError('Cost price must be zero or more');
  if (!Number.isInteger(input.stockQty)) throw new RepoError('Stock must be a whole number');
  if (!Number.isInteger(input.lowStockThreshold) || input.lowStockThreshold < 0)
    throw new RepoError('Low stock level must be zero or more');
}

export async function createProduct(input: ProductInput, actor: Actor): Promise<Product> {
  validateProduct(input);
  const db = await getDb();
  const tx = db.transaction(['products', 'audit'], 'readwrite');
  const now = nowIso();
  const product: Product = {
    ...input,
    name: input.name.trim(),
    sku: input.sku.trim(),
    barcode: input.barcode.trim(),
    id: newId('prd_'),
    createdAt: now,
    updatedAt: now,
  };
  await tx.objectStore('products').put(product);
  await tx.objectStore('audit').put(
    makeAudit(actor, 'product_create', `${actor.name} added product "${product.name}" at ${formatMoney(product.price)}`, {
      productId: product.id,
      price: product.price,
      costPrice: product.costPrice,
    })
  );
  await tx.done;
  return product;
}

export async function updateProduct(id: string, patch: Partial<ProductInput>, actor: Actor): Promise<Product> {
  const db = await getDb();
  const tx = db.transaction(['products', 'audit'], 'readwrite');
  try {
    const existing = await tx.objectStore('products').get(id);
    if (!existing) throw new RepoError('Product not found');
    const next: Product = { ...existing, ...patch, id, updatedAt: nowIso() };
    validateProduct(next);
    const audit = tx.objectStore('audit');
    if (next.price !== existing.price || next.costPrice !== existing.costPrice) {
      await audit.put(
        makeAudit(
          actor,
          'price_edit',
          `${actor.name} changed "${existing.name}" price ${formatMoney(existing.price)} -> ${formatMoney(next.price)} (cost ${formatMoney(existing.costPrice)} -> ${formatMoney(next.costPrice)})`,
          {
            productId: id,
            oldPrice: existing.price,
            newPrice: next.price,
            oldCost: existing.costPrice,
            newCost: next.costPrice,
          }
        )
      );
    } else {
      await audit.put(makeAudit(actor, 'product_edit', `${actor.name} updated product "${next.name}"`, { productId: id }));
    }
    await tx.objectStore('products').put(next);
    await tx.done;
    return next;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

export async function deleteProduct(id: string, actor: Actor): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['products', 'audit'], 'readwrite');
  const existing = await tx.objectStore('products').get(id);
  if (!existing) throw new RepoError('Product not found');
  await tx.objectStore('products').delete(id);
  await tx.objectStore('audit').put(
    makeAudit(actor, 'product_delete', `${actor.name} deleted product "${existing.name}"`, { productId: id })
  );
  await tx.done;
}

export interface StockAdjustInput {
  type: 'restock' | 'spoilage' | 'count';
  /** For restock / spoilage: quantity to add or remove. For count: the counted quantity. */
  qty: number;
  reason: string;
}

export async function adjustStock(productId: string, input: StockAdjustInput, actor: Actor): Promise<Product> {
  if (!Number.isInteger(input.qty) || input.qty < 0) throw new RepoError('Quantity must be a whole number, zero or more');
  if (input.type === 'restock' && input.qty <= 0) throw new RepoError('Restock quantity must be more than zero');
  if (input.type === 'spoilage' && input.qty <= 0) throw new RepoError('Spoilage quantity must be more than zero');
  const reason = input.reason.trim();
  if (!reason) throw new RepoError('A reason is required for every stock adjustment');
  const db = await getDb();
  const tx = db.transaction(['products', 'stockAdjustments', 'audit'], 'readwrite');
  try {
    const product = await tx.objectStore('products').get(productId);
    if (!product) throw new RepoError('Product not found');
    let delta: number;
    if (input.type === 'restock') delta = input.qty;
    else if (input.type === 'spoilage') delta = -input.qty;
    else delta = input.qty - product.stockQty;
    const newQty = product.stockQty + delta;
    if (newQty < 0) throw new RepoError(`Cannot remove ${input.qty}; only ${product.stockQty} in stock`);
    const now = nowIso();
    const next: Product = { ...product, stockQty: newQty, updatedAt: now };
    await tx.objectStore('products').put(next);
    const record: StockAdjustment = {
      id: newId('adj_'),
      at: now,
      productId: product.id,
      productName: product.name,
      type: input.type,
      qtyChange: delta,
      previousQty: product.stockQty,
      newQty,
      reason,
      byId: actor.id,
      byName: actor.name,
    };
    await tx.objectStore('stockAdjustments').put(record);
    await tx.objectStore('audit').put(
      makeAudit(actor, 'stock_adjust', `${actor.name} ${input.type} on "${product.name}": ${delta >= 0 ? '+' : ''}${delta} (${reason})`, {
        productId,
        previousQty: product.stockQty,
        newQty,
      })
    );
    await tx.done;
    return next;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

export async function listStockAdjustments(limit = 300): Promise<StockAdjustment[]> {
  const db = await getDb();
  const all = await db.getAll('stockAdjustments');
  return all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

// ---------------------------------------------------------------------------
// Users / auth
// ---------------------------------------------------------------------------

export async function listUsers(): Promise<User[]> {
  const db = await getDb();
  const all = await db.getAll('users');
  const rank: Record<string, number> = { admin: 0, manager: 1, cashier: 2 };
  return all.sort((a, b) => rank[a.role] - rank[b.role] || a.name.localeCompare(b.name));
}

export async function authenticate(pin: string): Promise<User | null> {
  if (!isValidPin(pin)) return null;
  const db = await getDb();
  const users = await db.getAll('users');
  for (const user of users) {
    if (!user.active) continue;
    const hash = await hashPin(pin, user.pinSalt);
    if (hash === user.pinHash) return user;
  }
  return null;
}

export async function updateUserPin(userId: string, newPin: string, actor: Actor): Promise<void> {
  if (!isValidPin(newPin)) throw new RepoError('PIN must be exactly 4 digits');
  const db = await getDb();
  const user = await db.get('users', userId);
  if (!user) throw new RepoError('User not found');
  const salt = randomSalt();
  const pinHash = await hashPin(newPin, salt);
  const tx = db.transaction(['users', 'audit'], 'readwrite');
  await tx.objectStore('users').put({ ...user, pinSalt: salt, pinHash });
  await tx.objectStore('audit').put(makeAudit(actor, 'staff_update', `${actor.name} changed the PIN for ${user.name}`));
  await tx.done;
}

export async function setUserActive(userId: string, active: boolean, actor: Actor): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['users', 'audit'], 'readwrite');
  const user = await tx.objectStore('users').get(userId);
  if (!user) throw new RepoError('User not found');
  if (!active && user.role === 'admin') throw new RepoError('The owner account cannot be disabled');
  await tx.objectStore('users').put({ ...user, active });
  await tx.objectStore('audit').put(
    makeAudit(actor, 'staff_update', `${actor.name} ${active ? 'enabled' : 'disabled'} staff account ${user.name}`)
  );
  await tx.done;
}

export async function updateUserName(userId: string, name: string, actor: Actor): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new RepoError('Name is required');
  const db = await getDb();
  const tx = db.transaction(['users', 'audit'], 'readwrite');
  const user = await tx.objectStore('users').get(userId);
  if (!user) throw new RepoError('User not found');
  await tx.objectStore('users').put({ ...user, name: trimmed });
  await tx.objectStore('audit').put(makeAudit(actor, 'staff_update', `${actor.name} renamed staff ${user.name} to ${trimmed}`));
  await tx.done;
}

// ---------------------------------------------------------------------------
// Held orders (tables, parked tabs)
// ---------------------------------------------------------------------------

export async function listHeldOrders(): Promise<HeldOrder[]> {
  const db = await getDb();
  const all = await db.getAll('heldOrders');
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface HeldOrderInput {
  id?: string;
  label: string;
  orderMode: OrderMode;
  tableNo: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  lines: CartLine[];
  cartDiscount: Discount | null;
}

export async function saveHeldOrder(input: HeldOrderInput, actor: Actor): Promise<HeldOrder> {
  if (input.lines.length === 0) throw new RepoError('Cannot hold an empty order');
  const label = input.label.trim() || (input.orderMode === 'dine_in' && input.tableNo.trim() ? `Table ${input.tableNo.trim()}` : 'Parked order');
  const db = await getDb();
  const tx = db.transaction(['heldOrders'], 'readwrite');
  const existing = input.id ? await tx.objectStore('heldOrders').get(input.id) : undefined;
  const now = nowIso();
  const record: HeldOrder = {
    id: existing?.id ?? input.id ?? newId('held_'),
    label,
    orderMode: input.orderMode,
    tableNo: input.tableNo.trim(),
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    customerAddress: input.customerAddress.trim(),
    lines: input.lines,
    cartDiscount: input.cartDiscount,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    createdById: existing?.createdById ?? actor.id,
    createdByName: existing?.createdByName ?? actor.name,
  };
  await tx.objectStore('heldOrders').put(record);
  await tx.done;
  return record;
}

export async function deleteHeldOrder(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('heldOrders', id);
}

export async function mergeHeldOrders(targetId: string, sourceId: string, actor: Actor): Promise<HeldOrder> {
  if (targetId === sourceId) throw new RepoError('Pick two different orders to merge');
  const db = await getDb();
  const tx = db.transaction(['heldOrders'], 'readwrite');
  try {
    const store = tx.objectStore('heldOrders');
    const target = await store.get(targetId);
    const source = await store.get(sourceId);
    if (!target || !source) throw new RepoError('Held order not found');
    const merged: HeldOrder = {
      ...target,
      lines: mergeLines(target.lines, source.lines),
      updatedAt: nowIso(),
      label: `${target.label} + ${source.label}`,
    };
    await store.put(merged);
    await store.delete(sourceId);
    await tx.done;
    void actor;
    return merged;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

export async function splitHeldOrder(
  orderId: string,
  lineIds: string[],
  actor: Actor
): Promise<{ original: HeldOrder | null; split: HeldOrder }> {
  if (lineIds.length === 0) throw new RepoError('Select at least one item to split off');
  const db = await getDb();
  const tx = db.transaction(['heldOrders'], 'readwrite');
  try {
    const store = tx.objectStore('heldOrders');
    const order = await store.get(orderId);
    if (!order) throw new RepoError('Held order not found');
    const moving = order.lines.filter((l) => lineIds.includes(l.lineId));
    if (moving.length === 0) throw new RepoError('Selected items are not in this order');
    const staying = order.lines.filter((l) => !lineIds.includes(l.lineId));
    const now = nowIso();
    const split: HeldOrder = {
      ...order,
      id: newId('held_'),
      label: `${order.label} (split)`,
      lines: moving,
      cartDiscount: null,
      createdAt: now,
      updatedAt: now,
      createdById: actor.id,
      createdByName: actor.name,
    };
    await store.put(split);
    let original: HeldOrder | null = null;
    if (staying.length > 0) {
      original = { ...order, lines: staying, updatedAt: now };
      await store.put(original);
    } else {
      await store.delete(orderId);
    }
    await tx.done;
    return { original, split };
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------

export interface CompleteSaleInput {
  clientOrderId: string;
  lines: CartLine[];
  cartDiscount: Discount | null;
  orderMode: OrderMode;
  tableNo?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  payments: Payment[];
  heldOrderId?: string;
  actor: Actor;
  /** Optional override used only by the seeder for historical timestamps. */
  createdAt?: string;
}

function normalizePhone(value: string): string {
  return value.replace(/[^\d+]/g, '');
}

/**
 * Complete a sale atomically:
 * idempotency check -> totals -> payment validation -> stock check + deduction -> receipt number -> audit.
 */
export async function completeSale(input: CompleteSaleInput): Promise<Sale> {
  const db = await getDb();
  const tx = db.transaction(
    ['products', 'sales', 'shifts', 'heldOrders', 'counters', 'stockAdjustments', 'audit', 'settings'],
    'readwrite'
  );
  try {
    const salesStore = tx.objectStore('sales');
    const existingKey = await salesStore.index('byClientOrderId').getKey(input.clientOrderId);
    if (existingKey) {
      const existing = await salesStore.get(existingKey);
      await tx.done;
      return existing as Sale;
    }

    const settings = (await tx.objectStore('settings').get('app')) ?? { ...DEFAULT_SETTINGS };
    if (!input.lines || input.lines.length === 0) throw new RepoError('Cart is empty');
    for (const line of input.lines) {
      if (!Number.isInteger(line.qty) || line.qty <= 0) throw new RepoError(`Invalid quantity for ${line.name}`);
    }
    const totals = computeTotals(input.lines, input.cartDiscount, settings.taxRateBp);
    if (totals.total <= 0) throw new RepoError('Total must be more than zero');

    // Payments
    if (!input.payments || input.payments.length === 0) throw new RepoError('Add at least one payment');
    const payments: Payment[] = [];
    let applied = 0;
    let changeDue = 0;
    for (const raw of input.payments) {
      const remaining = totals.total - applied;
      if (remaining <= 0) throw new RepoError('Payments are more than the total');
      const requested = Math.round(raw.amount);
      if (!Number.isFinite(requested) || requested <= 0) throw new RepoError('Payment amount must be more than zero');
      if (raw.method === 'cash') {
        const amount = Math.min(requested, remaining);
        const tendered = raw.tendered === undefined ? requested : Math.round(raw.tendered);
        if (tendered < amount) throw new RepoError('Cash tendered is less than the amount due');
        const change = tendered - amount;
        applied += amount;
        changeDue += change;
        payments.push({ method: 'cash', amount, tendered, change });
      } else if (raw.method === 'momo') {
        if (requested > remaining) throw new RepoError('MoMo payment is more than the remaining balance');
        const phone = normalizePhone(raw.momoPhone ?? '');
        if (!/^\+?\d{9,13}$/.test(phone)) throw new RepoError('Enter a valid MoMo phone number');
        if (!raw.momoRef || !raw.momoRef.trim()) throw new RepoError('MoMo reference ID is required');
        if (raw.momoStatus !== 'pending' && raw.momoStatus !== 'confirmed')
          throw new RepoError('Choose whether the MoMo payment is pending or confirmed');
        applied += requested;
        payments.push({
          method: 'momo',
          amount: requested,
          momoPhone: phone,
          momoRef: raw.momoRef.trim(),
          momoStatus: raw.momoStatus,
        });
      } else if (raw.method === 'card' || raw.method === 'bank') {
        if (requested > remaining) throw new RepoError('Payment is more than the remaining balance');
        applied += requested;
        payments.push({ method: raw.method, amount: requested, reference: (raw.reference ?? '').trim() || undefined });
      } else {
        throw new RepoError('Unknown payment method');
      }
    }
    if (applied < totals.total) {
      throw new RepoError(`Payments are short by ${formatMoney(totals.total - applied, settings.currencySymbol)}`);
    }

    // Stock check + deduction (aggregate per product)
    const productsStore = tx.objectStore('products');
    const qtyByProduct = new Map<string, number>();
    for (const line of input.lines) {
      qtyByProduct.set(line.productId, (qtyByProduct.get(line.productId) ?? 0) + line.qty);
    }
    const now = input.createdAt ?? nowIso();
    const receiptCounter = (await tx.objectStore('counters').get('receipt'))?.value ?? 0;
    const nextReceipt = receiptCounter + 1;
    const receiptNo = formatReceiptNo(nextReceipt);

    const stockUpdates: Array<{ product: Product; qty: number }> = [];
    for (const [productId, qty] of qtyByProduct) {
      const product = await productsStore.get(productId);
      if (!product) throw new RepoError('A product in this cart no longer exists. Remove it and try again.');
      if (!product.active) throw new RepoError(`"${product.name}" is no longer available`);
      if (product.trackStock) {
        if (product.stockQty < qty) {
          throw new RepoError(`Not enough stock for "${product.name}". In stock: ${product.stockQty}, needed: ${qty}`);
        }
        stockUpdates.push({ product, qty });
      }
    }

    const items: SaleItem[] = input.lines.map((line) => {
      const grossUnit = line.unitPrice + line.modifiers.reduce((a, m) => a + m.priceDelta, 0);
      const gross = grossUnit * line.qty;
      const lineTotal =
        line.discount === null
          ? gross
          : line.discount.type === 'percent'
            ? gross - Math.round((gross * Math.min(100, Math.max(0, line.discount.value))) / 100)
            : gross - Math.min(gross, Math.max(0, Math.round(line.discount.value)));
      return {
        productId: line.productId,
        name: line.name,
        categoryId: line.categoryId,
        unitPrice: line.unitPrice,
        costPrice: line.costPrice,
        qty: line.qty,
        modifiers: line.modifiers,
        note: line.note,
        lineDiscount: line.discount,
        lineTotal: Math.max(0, lineTotal),
      };
    });

    const openShift = await tx.objectStore('shifts').index('byStatus').get('open');
    const sale: Sale = {
      id: newId('sale_'),
      clientOrderId: input.clientOrderId,
      receiptNo,
      createdAt: now,
      cashierId: input.actor.id,
      cashierName: input.actor.name,
      orderMode: input.orderMode,
      tableNo: (input.tableNo ?? '').trim(),
      customerName: (input.customerName ?? '').trim(),
      customerPhone: (input.customerPhone ?? '').trim(),
      customerAddress: (input.customerAddress ?? '').trim(),
      items,
      subtotal: totals.subtotal,
      lineDiscountTotal: totals.lineDiscountTotal,
      cartDiscount: input.cartDiscount,
      cartDiscountAmount: totals.cartDiscountAmount,
      taxRateBp: settings.taxRateBp,
      taxAmount: totals.taxAmount,
      total: totals.total,
      cogs: totals.cogs,
      payments,
      changeDue,
      shiftId: openShift?.id ?? null,
      status: 'completed',
      heldOrderId: input.heldOrderId,
    };

    await salesStore.put(sale);
    await tx.objectStore('counters').put({ name: 'receipt', value: nextReceipt });

    const adjStore = tx.objectStore('stockAdjustments');
    for (const { product, qty } of stockUpdates) {
      const previousQty = product.stockQty;
      const newQty = previousQty - qty;
      await productsStore.put({ ...product, stockQty: newQty, updatedAt: nowIso() });
      await adjStore.put({
        id: newId('adj_'),
        at: now,
        productId: product.id,
        productName: product.name,
        type: 'sale',
        qtyChange: -qty,
        previousQty,
        newQty,
        reason: `Sale ${receiptNo}`,
        byId: input.actor.id,
        byName: input.actor.name,
      } satisfies StockAdjustment);
    }

    const audit = tx.objectStore('audit');
    const discountTotal = totals.lineDiscountTotal + totals.cartDiscountAmount;
    if (discountTotal > 0) {
      await audit.put(
        makeAudit(
          input.actor,
          'discount',
          `${input.actor.name} gave ${formatMoney(discountTotal, settings.currencySymbol)} discount on ${receiptNo}`,
          { receiptNo, discountTotal, cartDiscount: input.cartDiscount, saleId: sale.id }
        )
      );
    }
    await audit.put(
      makeAudit(
        input.actor,
        'sale',
        `${input.actor.name} completed sale ${receiptNo} for ${formatMoney(sale.total, settings.currencySymbol)}`,
        { saleId: sale.id, receiptNo, total: sale.total, payments: payments.map((p) => ({ method: p.method, amount: p.amount })) }
      )
    );

    if (input.heldOrderId) {
      await tx.objectStore('heldOrders').delete(input.heldOrderId);
    }

    await tx.done;
    return sale;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

export async function getSale(id: string): Promise<Sale | undefined> {
  const db = await getDb();
  return db.get('sales', id);
}

export async function listSales(): Promise<Sale[]> {
  const db = await getDb();
  const all = await db.getAll('sales');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listRefunds(): Promise<Refund[]> {
  const db = await getDb();
  const all = await db.getAll('refunds');
  return all.sort((a, b) => b.at.localeCompare(a.at));
}

export async function refundSale(saleId: string, actor: Actor, reason: string, kind: 'refund' | 'void'): Promise<Refund> {
  const cleanReason = reason.trim() || 'No reason given';
  const db = await getDb();
  const tx = db.transaction(['sales', 'refunds', 'products', 'shifts', 'stockAdjustments', 'audit'], 'readwrite');
  try {
    const salesStore = tx.objectStore('sales');
    const sale = await salesStore.get(saleId);
    if (!sale) throw new RepoError('Sale not found');
    if (sale.status !== 'completed') throw new RepoError(`This sale is already ${sale.status}`);
    const now = nowIso();
    const openShift = await tx.objectStore('shifts').index('byStatus').get('open');
    const refund: Refund = {
      id: newId('ref_'),
      saleId: sale.id,
      receiptNo: sale.receiptNo,
      at: now,
      byId: actor.id,
      byName: actor.name,
      kind,
      reason: cleanReason,
      amount: sale.total,
      taxAmount: sale.taxAmount,
      cogs: sale.cogs,
      items: sale.items,
      payments: sale.payments.map((p) => ({ method: p.method, amount: p.amount })),
      shiftId: openShift?.id ?? null,
    };
    await tx.objectStore('refunds').put(refund);
    await salesStore.put({ ...sale, status: kind === 'void' ? 'voided' : 'refunded' });

    const productsStore = tx.objectStore('products');
    const adjStore = tx.objectStore('stockAdjustments');
    const qtyByProduct = new Map<string, { qty: number; name: string }>();
    for (const item of sale.items) {
      const prev = qtyByProduct.get(item.productId);
      qtyByProduct.set(item.productId, { qty: (prev?.qty ?? 0) + item.qty, name: item.name });
    }
    for (const [productId, info] of qtyByProduct) {
      const product = await productsStore.get(productId);
      if (!product || !product.trackStock) continue;
      const previousQty = product.stockQty;
      const newQty = previousQty + info.qty;
      await productsStore.put({ ...product, stockQty: newQty, updatedAt: now });
      await adjStore.put({
        id: newId('adj_'),
        at: now,
        productId,
        productName: product.name,
        type: 'refund',
        qtyChange: info.qty,
        previousQty,
        newQty,
        reason: `${kind === 'void' ? 'Void' : 'Refund'} ${sale.receiptNo}`,
        byId: actor.id,
        byName: actor.name,
      } satisfies StockAdjustment);
    }
    await tx.objectStore('audit').put(
      makeAudit(actor, kind === 'void' ? 'void' : 'refund', `${actor.name} ${kind === 'void' ? 'voided' : 'refunded'} ${sale.receiptNo} (${formatMoney(refund.amount)}): ${cleanReason}`, {
        saleId: sale.id,
        receiptNo: sale.receiptNo,
        amount: refund.amount,
        reason: cleanReason,
      })
    );
    await tx.done;
    return refund;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Shifts / cash drawer
// ---------------------------------------------------------------------------

export async function getOpenShift(): Promise<Shift | undefined> {
  const db = await getDb();
  return db.getFromIndex('shifts', 'byStatus', 'open');
}

export async function listShifts(): Promise<Shift[]> {
  const db = await getDb();
  const all = await db.getAll('shifts');
  return all.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

export async function openShift(openingFloat: number, actor: Actor, at?: string): Promise<Shift> {
  if (!Number.isInteger(openingFloat) || openingFloat < 0) throw new RepoError('Starting float must be zero or more');
  const db = await getDb();
  const tx = db.transaction(['shifts', 'audit'], 'readwrite');
  try {
    const existing = await tx.objectStore('shifts').index('byStatus').get('open');
    if (existing) throw new RepoError(`A shift is already open (opened by ${existing.openedByName})`);
    const shift: Shift = {
      id: newId('shift_'),
      openedAt: at ?? nowIso(),
      openedById: actor.id,
      openedByName: actor.name,
      openingFloat,
      status: 'open',
    };
    await tx.objectStore('shifts').put(shift);
    await tx.objectStore('audit').put(
      makeAudit(actor, 'shift_open', `${actor.name} opened shift with float ${formatMoney(openingFloat)}`, {
        shiftId: shift.id,
        openingFloat,
      })
    );
    await tx.done;
    return shift;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

export async function listCashMovements(shiftId?: string): Promise<CashMovement[]> {
  const db = await getDb();
  const all = shiftId
    ? await db.getAllFromIndex('cashMovements', 'byShift', shiftId)
    : await db.getAll('cashMovements');
  return all.sort((a, b) => b.at.localeCompare(a.at));
}

export async function addCashMovement(
  shiftId: string,
  type: 'drop' | 'payout',
  amount: number,
  reason: string,
  actor: Actor
): Promise<CashMovement> {
  if (!Number.isInteger(amount) || amount <= 0) throw new RepoError('Amount must be more than zero');
  const cleanReason = reason.trim();
  if (!cleanReason) throw new RepoError('A reason is required');
  const db = await getDb();
  const tx = db.transaction(['shifts', 'cashMovements', 'audit'], 'readwrite');
  try {
    const shift = await tx.objectStore('shifts').get(shiftId);
    if (!shift) throw new RepoError('Shift not found');
    if (shift.status !== 'open') throw new RepoError('This shift is already closed');
    const movement: CashMovement = {
      id: newId('cash_'),
      shiftId,
      at: nowIso(),
      type,
      amount,
      reason: cleanReason,
      byId: actor.id,
      byName: actor.name,
    };
    await tx.objectStore('cashMovements').put(movement);
    await tx.objectStore('audit').put(
      makeAudit(
        actor,
        type === 'drop' ? 'cash_drop' : 'cash_payout',
        `${actor.name} recorded ${type === 'drop' ? 'cash drop' : 'paid out'} ${formatMoney(amount)}: ${cleanReason}`,
        { shiftId, amount, reason: cleanReason }
      )
    );
    await tx.done;
    return movement;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

export interface ShiftData {
  shift: Shift;
  sales: Sale[];
  refunds: Refund[];
  movements: CashMovement[];
}

export async function getShiftData(shiftId: string): Promise<ShiftData | null> {
  const db = await getDb();
  const tx = db.transaction(['shifts', 'sales', 'refunds', 'cashMovements'], 'readonly');
  const shift = await tx.objectStore('shifts').get(shiftId);
  if (!shift) return null;
  const sales = await tx.objectStore('sales').index('byShift').getAll(shiftId);
  const refunds = await tx.objectStore('refunds').index('byShift').getAll(shiftId);
  const movements = await tx.objectStore('cashMovements').index('byShift').getAll(shiftId);
  await tx.done;
  return { shift, sales, refunds, movements };
}

function reportFor(data: ShiftData, countedCash: number, countMode: 'blind' | 'guided', closedAt: string, closedByName: string): ZReport {
  const input: ZReportInput = {
    shift: data.shift,
    sales: data.sales,
    refunds: data.refunds,
    movements: data.movements,
    countedCash,
    countMode,
    closedAt,
    closedByName,
  };
  return buildZReport(input);
}

/** Expected cash in the drawer right now (used by the guided close and the open-shift view). */
export async function previewZReport(shiftId: string, countedCash = 0, countMode: 'blind' | 'guided' = 'blind'): Promise<ZReport | null> {
  const data = await getShiftData(shiftId);
  if (!data) return null;
  if (data.shift.status === 'closed' && data.shift.zReport) return data.shift.zReport;
  return reportFor(data, countedCash, countMode, nowIso(), '');
}

export async function closeShift(
  shiftId: string,
  countedCash: number,
  countMode: 'blind' | 'guided',
  actor: Actor
): Promise<ZReport> {
  if (!Number.isInteger(countedCash) || countedCash < 0) throw new RepoError('Counted cash must be zero or more');
  const db = await getDb();
  const tx = db.transaction(['shifts', 'sales', 'refunds', 'cashMovements', 'audit'], 'readwrite');
  try {
    const shiftStore = tx.objectStore('shifts');
    const shift = await shiftStore.get(shiftId);
    if (!shift) throw new RepoError('Shift not found');
    if (shift.status !== 'open') throw new RepoError('This shift is already closed');
    const sales = await tx.objectStore('sales').index('byShift').getAll(shiftId);
    const refunds = await tx.objectStore('refunds').index('byShift').getAll(shiftId);
    const movements = await tx.objectStore('cashMovements').index('byShift').getAll(shiftId);
    const closedAt = nowIso();
    const report = reportFor({ shift, sales, refunds, movements }, countedCash, countMode, closedAt, actor.name);
    const closed: Shift = {
      ...shift,
      status: 'closed',
      closedAt,
      closedById: actor.id,
      closedByName: actor.name,
      countMode,
      countedCash,
      zReport: report,
    };
    await shiftStore.put(closed);
    const audit = tx.objectStore('audit');
    await audit.put(
      makeAudit(
        actor,
        'shift_close',
        `${actor.name} closed shift: expected ${formatMoney(report.expectedCash)}, counted ${formatMoney(report.countedCash)}, ${report.overShort === 0 ? 'balanced' : report.overShort > 0 ? `over ${formatMoney(report.overShort)}` : `short ${formatMoney(-report.overShort)}`}`,
        { shiftId, expectedCash: report.expectedCash, countedCash: report.countedCash, overShort: report.overShort }
      )
    );
    if (actor.id !== shift.openedById) {
      await audit.put(
        makeAudit(actor, 'shift_override', `${actor.name} closed shift opened by ${shift.openedByName}`, {
          shiftId,
          openedById: shift.openedById,
          closedById: actor.id,
        })
      );
    }
    await tx.done;
    return report;
  } catch (err) {
    tx.done.catch(() => {});
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export async function listAudit(limit = 500): Promise<AuditRecord[]> {
  const db = await getDb();
  const all = await db.getAll('audit');
  return all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

export async function addAudit(
  actor: Actor,
  action: string,
  summary: string,
  details?: Record<string, unknown>
): Promise<void> {
  const db = await getDb();
  await db.put('audit', makeAudit(actor, action, summary, details));
}
