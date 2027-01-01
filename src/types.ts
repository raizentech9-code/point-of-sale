// Shared domain types for Point of Sale. All money values are INTEGER PESEWAS (1 GHS = 100).

export type Role = 'admin' | 'manager' | 'cashier';

export type OrderMode = 'dine_in' | 'takeaway' | 'delivery';

export type PaymentMethod = 'cash' | 'momo' | 'card' | 'bank';

export type MomoStatus = 'pending' | 'confirmed';

export interface Discount {
  type: 'percent' | 'fixed';
  /** percent: 0-100 (whole or decimal), fixed: pesewas */
  value: number;
}

export interface CartModifier {
  id: string;
  name: string;
  priceDelta: number;
}

export interface CartLine {
  lineId: string;
  productId: string;
  name: string;
  categoryId: string;
  /** Base unit price in pesewas, before modifiers. */
  unitPrice: number;
  /** Unit cost in pesewas at the time of sale. */
  costPrice: number;
  qty: number;
  modifiers: CartModifier[];
  note: string;
  discount: Discount | null;
}

export interface CartTotals {
  /** Sum of line totals after line discounts. */
  subtotal: number;
  /** Total value of line-level discounts. */
  lineDiscountTotal: number;
  /** Value of the cart-level discount. */
  cartDiscountAmount: number;
  /** Amount tax is computed on (subtotal - cart discount). */
  taxable: number;
  taxAmount: number;
  total: number;
  itemCount: number;
  /** Cost of goods for the cart. */
  cogs: number;
}

export interface Category {
  id: string;
  name: string;
  color: string;
  sort: number;
}

export interface Modifier {
  id: string;
  name: string;
  priceDelta: number;
  group: string;
}

export interface Product {
  id: string;
  name: string;
  categoryId: string;
  price: number;
  costPrice: number;
  sku: string;
  barcode: string;
  trackStock: boolean;
  stockQty: number;
  lowStockThreshold: number;
  modifierIds: string[];
  emoji: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  name: string;
  role: Role;
  pinHash: string;
  pinSalt: string;
  active: boolean;
}

export interface AuditRecord {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  actorRole: Role | 'system';
  action: string;
  summary: string;
  details?: Record<string, unknown>;
}

export interface StockAdjustment {
  id: string;
  at: string;
  productId: string;
  productName: string;
  type: 'restock' | 'spoilage' | 'count' | 'sale' | 'refund';
  qtyChange: number;
  previousQty: number;
  newQty: number;
  reason: string;
  byId: string;
  byName: string;
}

export interface Payment {
  method: PaymentMethod;
  /** Amount applied to the bill (for cash: tendered - change). */
  amount: number;
  /** Cash only: what the customer handed over. */
  tendered?: number;
  /** Cash only: change given. */
  change?: number;
  momoPhone?: string;
  momoRef?: string;
  momoStatus?: MomoStatus;
  reference?: string;
}

export interface SaleItem {
  productId: string;
  name: string;
  categoryId: string;
  unitPrice: number;
  costPrice: number;
  qty: number;
  modifiers: CartModifier[];
  note: string;
  lineDiscount: Discount | null;
  lineTotal: number;
}

export interface Sale {
  id: string;
  /** Idempotency key from the client. A repeat charge with the same key returns this sale. */
  clientOrderId: string;
  receiptNo: string;
  createdAt: string;
  cashierId: string;
  cashierName: string;
  orderMode: OrderMode;
  tableNo: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  items: SaleItem[];
  subtotal: number;
  lineDiscountTotal: number;
  cartDiscount: Discount | null;
  cartDiscountAmount: number;
  taxRateBp: number;
  taxAmount: number;
  total: number;
  cogs: number;
  payments: Payment[];
  changeDue: number;
  shiftId: string | null;
  status: 'completed' | 'refunded' | 'voided';
  heldOrderId?: string;
}

export interface Refund {
  id: string;
  saleId: string;
  receiptNo: string;
  at: string;
  byId: string;
  byName: string;
  kind: 'refund' | 'void';
  reason: string;
  amount: number;
  taxAmount: number;
  cogs: number;
  items: SaleItem[];
  payments: Array<{ method: PaymentMethod; amount: number }>;
  shiftId: string | null;
}

export interface Shift {
  id: string;
  openedAt: string;
  openedById: string;
  openedByName: string;
  openingFloat: number;
  status: 'open' | 'closed';
  closedAt?: string;
  closedById?: string;
  closedByName?: string;
  countMode?: 'blind' | 'guided';
  countedCash?: number;
  zReport?: ZReport;
}

export interface CashMovement {
  id: string;
  shiftId: string;
  at: string;
  type: 'drop' | 'payout';
  amount: number;
  reason: string;
  byId: string;
  byName: string;
}

export interface ZReport {
  shiftId: string;
  openedAt: string;
  closedAt: string;
  openedByName: string;
  closedByName: string;
  openingFloat: number;
  saleCount: number;
  refundCount: number;
  grossByMethod: Record<PaymentMethod, number>;
  refundsByMethod: Record<PaymentMethod, number>;
  netByMethod: Record<PaymentMethod, number>;
  grossTotal: number;
  refundTotal: number;
  netTotal: number;
  taxTotal: number;
  dropsTotal: number;
  payoutsTotal: number;
  cashSales: number;
  cashRefunds: number;
  expectedCash: number;
  countedCash: number;
  overShort: number;
  countMode: 'blind' | 'guided';
}

export interface HeldOrder {
  id: string;
  label: string;
  orderMode: OrderMode;
  tableNo: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  lines: CartLine[];
  cartDiscount: Discount | null;
  createdAt: string;
  updatedAt: string;
  createdById: string;
  createdByName: string;
}

export interface PaystackSettings {
  mode: 'manual' | 'test' | 'live';
  publicKey: string;
}

export interface Settings {
  id: 'app';
  businessName: string;
  phone: string;
  address: string;
  currencySymbol: string;
  taxRateBp: number;
  footer: string;
  logoDataUrl: string;
  receiptWidth: 58 | 80;
  lowStockDefault: number;
  paystack: PaystackSettings;
  theme: 'dark' | 'light';
  lastBackupAt?: string;
}

export interface BackupFile {
  app: 'Point of Sale';
  version: 1;
  exportedAt: string;
  data: {
    settings: Settings[];
    categories: Category[];
    modifiers: Modifier[];
    products: Product[];
    users: User[];
    sales: Sale[];
    refunds: Refund[];
    shifts: Shift[];
    cashMovements: CashMovement[];
    stockAdjustments: StockAdjustment[];
    heldOrders: HeldOrder[];
    audit: AuditRecord[];
    counters: Counter[];
  };
}

export interface Counter {
  name: string;
  value: number;
}
