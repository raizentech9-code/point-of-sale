import { getDb } from './db';
import {
  DEFAULT_SETTINGS,
  addAudit,
  addCashMovement,
  closeShift,
  completeSale,
  getOpenShift,
  openShift,
  previewZReport,
  type Actor,
} from './repo';
import { cartLineFromProduct, computeTotals, newId } from '../lib/cart';
import { formatReceiptNo } from '../lib/receipt';
import { hashPin, randomSalt } from '../lib/hash';
import type {
  CartLine,
  Category,
  Modifier,
  OrderMode,
  Payment,
  Product,
  Sale,
  User,
} from '../types';

export const DEFAULT_PINS: Record<'admin' | 'manager' | 'cashier', string> = {
  admin: '1234',
  manager: '2345',
  cashier: '3456',
};

const CATEGORIES: Category[] = [
  { id: 'cat_food', name: 'Food', color: '#f5b83d', sort: 0 },
  { id: 'cat_drinks', name: 'Drinks', color: '#3ecf8e', sort: 1 },
  { id: 'cat_cocktails', name: 'Cocktails', color: '#f472b6', sort: 2 },
  { id: 'cat_shisha', name: 'Shisha/Extras', color: '#a78bfa', sort: 3 },
  { id: 'cat_takeaway', name: 'Takeaway', color: '#60a5fa', sort: 4 },
];

const MODIFIERS: Modifier[] = [
  { id: 'mod_extra_spicy', name: 'Extra spicy', priceDelta: 0, group: 'Spice' },
  { id: 'mod_no_pepper', name: 'No pepper', priceDelta: 0, group: 'Spice' },
  { id: 'mod_mild', name: 'Mild', priceDelta: 0, group: 'Spice' },
  { id: 'mod_no_ice', name: 'No ice', priceDelta: 0, group: 'Ice' },
  { id: 'mod_extra_ice', name: 'Extra ice', priceDelta: 0, group: 'Ice' },
  { id: 'mod_extra_sauce', name: 'Extra pepper sauce', priceDelta: 500, group: 'Extras' },
  { id: 'mod_double_shot', name: 'Double shot', priceDelta: 2000, group: 'Extras' },
  { id: 'mod_well_done', name: 'Well done', priceDelta: 0, group: 'Kitchen' },
];

interface SeedProduct {
  id: string;
  name: string;
  categoryId: string;
  price: number;
  costPrice: number;
  sku: string;
  stockQty: number;
  lowStockThreshold: number;
  modifierIds: string[];
  emoji: string;
  trackStock?: boolean;
}

const PRODUCTS: SeedProduct[] = [
  { id: 'prd_jollof', name: 'Jollof Rice & Chicken', categoryId: 'cat_food', price: 6500, costPrice: 2800, sku: 'FOD-001', stockQty: 60, lowStockThreshold: 10, modifierIds: ['mod_extra_spicy', 'mod_no_pepper', 'mod_extra_sauce'], emoji: '🍛' },
  { id: 'prd_waakye', name: 'Waakye Special', categoryId: 'cat_food', price: 5500, costPrice: 2200, sku: 'FOD-002', stockQty: 50, lowStockThreshold: 10, modifierIds: ['mod_extra_spicy', 'mod_no_pepper', 'mod_mild', 'mod_extra_sauce'], emoji: '🍲' },
  { id: 'prd_banku', name: 'Banku & Tilapia', categoryId: 'cat_food', price: 9500, costPrice: 4500, sku: 'FOD-003', stockQty: 30, lowStockThreshold: 8, modifierIds: ['mod_extra_spicy', 'mod_no_pepper'], emoji: '🐟' },
  { id: 'prd_wings', name: 'Chicken Wings (6 pcs)', categoryId: 'cat_food', price: 8500, costPrice: 3800, sku: 'FOD-004', stockQty: 40, lowStockThreshold: 8, modifierIds: ['mod_extra_spicy', 'mod_extra_sauce', 'mod_well_done'], emoji: '🍗' },
  { id: 'prd_kelewele', name: 'Kelewele', categoryId: 'cat_food', price: 2500, costPrice: 900, sku: 'FOD-005', stockQty: 45, lowStockThreshold: 10, modifierIds: ['mod_extra_spicy'], emoji: '🍌' },
  { id: 'prd_yam', name: 'Yam Chips & Shito', categoryId: 'cat_food', price: 3500, costPrice: 1300, sku: 'FOD-006', stockQty: 35, lowStockThreshold: 10, modifierIds: ['mod_extra_sauce'], emoji: '🍟' },
  { id: 'prd_club', name: 'Club Beer (Bottle)', categoryId: 'cat_drinks', price: 2500, costPrice: 1400, sku: 'DRK-001', stockQty: 120, lowStockThreshold: 24, modifierIds: ['mod_no_ice'], emoji: '🍺' },
  { id: 'prd_guinness', name: 'Guinness Foreign Extra', categoryId: 'cat_drinks', price: 3000, costPrice: 1700, sku: 'DRK-002', stockQty: 96, lowStockThreshold: 24, modifierIds: ['mod_no_ice'], emoji: '🍺' },
  { id: 'prd_castle', name: 'Castle Lite (Bottle)', categoryId: 'cat_drinks', price: 2800, costPrice: 1500, sku: 'DRK-003', stockQty: 72, lowStockThreshold: 18, modifierIds: ['mod_no_ice'], emoji: '🍻' },
  { id: 'prd_coke', name: 'Coca-Cola (350ml)', categoryId: 'cat_drinks', price: 1500, costPrice: 800, sku: 'DRK-004', stockQty: 80, lowStockThreshold: 20, modifierIds: ['mod_no_ice', 'mod_extra_ice'], emoji: '🥤' },
  { id: 'prd_water', name: 'Bottled Water (750ml)', categoryId: 'cat_drinks', price: 800, costPrice: 350, sku: 'DRK-005', stockQty: 9, lowStockThreshold: 12, modifierIds: ['mod_no_ice'], emoji: '💧' },
  { id: 'prd_malta', name: 'Malta Guinness', categoryId: 'cat_drinks', price: 2000, costPrice: 1100, sku: 'DRK-006', stockQty: 48, lowStockThreshold: 12, modifierIds: ['mod_no_ice'], emoji: '🥤' },
  { id: 'prd_redbull', name: 'Red Bull', categoryId: 'cat_drinks', price: 3500, costPrice: 2400, sku: 'DRK-007', stockQty: 36, lowStockThreshold: 10, modifierIds: ['mod_no_ice'], emoji: '⚡' },
  { id: 'prd_mojito', name: 'Mojito', categoryId: 'cat_cocktails', price: 7000, costPrice: 2400, sku: 'CKT-001', stockQty: 30, lowStockThreshold: 6, modifierIds: ['mod_extra_ice', 'mod_no_ice'], emoji: '🍹' },
  { id: 'prd_pinacolada', name: 'Piña Colada', categoryId: 'cat_cocktails', price: 7500, costPrice: 2600, sku: 'CKT-002', stockQty: 30, lowStockThreshold: 6, modifierIds: ['mod_extra_ice'], emoji: '🍹' },
  { id: 'prd_chapman', name: 'Chapman (Signature)', categoryId: 'cat_cocktails', price: 5500, costPrice: 1500, sku: 'CKT-003', stockQty: 40, lowStockThreshold: 8, modifierIds: ['mod_extra_ice', 'mod_no_ice'], emoji: '🍹' },
  { id: 'prd_sunrise', name: 'Akwaaba Sunrise', categoryId: 'cat_cocktails', price: 8000, costPrice: 2800, sku: 'CKT-004', stockQty: 24, lowStockThreshold: 6, modifierIds: [], emoji: '🍸' },
  { id: 'prd_espresso', name: 'Espresso Martini', categoryId: 'cat_cocktails', price: 8500, costPrice: 3000, sku: 'CKT-005', stockQty: 25, lowStockThreshold: 6, modifierIds: ['mod_double_shot'], emoji: '🍸' },
  { id: 'prd_mint_shisha', name: 'Mint Shisha', categoryId: 'cat_shisha', price: 15000, costPrice: 5500, sku: 'SHI-001', stockQty: 5, lowStockThreshold: 8, modifierIds: [], emoji: '💨' },
  { id: 'prd_apple_shisha', name: 'Double Apple Shisha', categoryId: 'cat_shisha', price: 16000, costPrice: 6000, sku: 'SHI-002', stockQty: 12, lowStockThreshold: 6, modifierIds: [], emoji: '💨' },
  { id: 'prd_ice', name: 'Ice Bucket', categoryId: 'cat_shisha', price: 1000, costPrice: 100, sku: 'EXT-001', stockQty: 60, lowStockThreshold: 10, modifierIds: [], emoji: '🧊' },
  { id: 'prd_sauce', name: 'Extra Pepper Sauce', categoryId: 'cat_shisha', price: 500, costPrice: 100, sku: 'EXT-002', stockQty: 90, lowStockThreshold: 10, modifierIds: [], emoji: '🌶️' },
  { id: 'prd_take_jollof', name: 'Jollof Takeaway Pack', categoryId: 'cat_takeaway', price: 7000, costPrice: 3000, sku: 'TKW-001', stockQty: 0, lowStockThreshold: 0, modifierIds: ['mod_extra_spicy', 'mod_no_pepper'], emoji: '🥡', trackStock: false },
  { id: 'prd_take_chicken', name: 'Grilled Chicken Takeaway', categoryId: 'cat_takeaway', price: 9000, costPrice: 4000, sku: 'TKW-002', stockQty: 30, lowStockThreshold: 8, modifierIds: ['mod_extra_spicy', 'mod_extra_sauce'], emoji: '🍗' },
  { id: 'prd_take_meat', name: 'Assorted Meat Pack', categoryId: 'cat_takeaway', price: 12000, costPrice: 5500, sku: 'TKW-003', stockQty: 30, lowStockThreshold: 8, modifierIds: ['mod_extra_spicy', 'mod_extra_sauce'], emoji: '🍱' },
];

async function buildUsers(): Promise<User[]> {
  const defs: Array<{ id: string; name: string; role: User['role']; pin: string }> = [
    { id: 'usr_admin', name: 'Robert (Owner)', role: 'admin', pin: DEFAULT_PINS.admin },
    { id: 'usr_manager', name: 'Ama Mensah', role: 'manager', pin: DEFAULT_PINS.manager },
    { id: 'usr_cashier', name: 'Kofi Boateng', role: 'cashier', pin: DEFAULT_PINS.cashier },
  ];
  const users: User[] = [];
  for (const d of defs) {
    const salt = randomSalt();
    users.push({ id: d.id, name: d.name, role: d.role, active: true, pinSalt: salt, pinHash: await hashPin(d.pin, salt) });
  }
  return users;
}

// Deterministic pseudo-random generator so seed data is repeatable.
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const LOW_STOCK_SKUS = new Set(['DRK-005', 'SHI-001']);

interface PlannedSale {
  createdAt: Date;
  items: Array<{ sku: string; qty: number; note?: string }>;
  mode: OrderMode;
  tableNo: string;
  customerName: string;
  customerAddress: string;
  cartDiscount: { type: 'percent' | 'fixed'; value: number } | null;
  payMethod: 'cash' | 'momo' | 'card' | 'bank';
}

function planSeedSales(now: Date): PlannedSale[] {
  const rand = lcg(20270101);
  const pool = PRODUCTS.filter((p) => !LOW_STOCK_SKUS.has(p.sku));
  const methods: PlannedSale['payMethod'][] = ['cash', 'momo', 'cash', 'card', 'momo', 'bank', 'cash'];
  const modes: OrderMode[] = ['dine_in', 'takeaway', 'dine_in', 'delivery', 'dine_in'];
  const customers = [
    { name: 'Akosua Darko', phone: '0244001122', address: 'Labone, Accra' },
    { name: 'Yaw Owusu', phone: '0209112233', address: 'East Legon, Accra' },
    { name: 'Efua Asante', phone: '0554433221', address: 'Cantonments, Accra' },
  ];
  const plans: PlannedSale[] = [];
  let counter = 0;
  for (let day = 6; day >= 0; day--) {
    const dayStart = new Date(now);
    dayStart.setDate(dayStart.getDate() - day);
    dayStart.setHours(0, 0, 0, 0);
    const count = day === 0 ? 4 : 4 + (day % 3);
    for (let i = 0; i < count; i++) {
      const createdAt = new Date(dayStart);
      if (day === 0) {
        const elapsed = Math.max(60000, now.getTime() - dayStart.getTime() - 60000);
        createdAt.setTime(dayStart.getTime() + Math.floor((elapsed * (i + 1)) / (count + 1)));
      } else {
        createdAt.setHours(11 + Math.floor(rand() * 11), Math.floor(rand() * 60), Math.floor(rand() * 60), 0);
      }
      const itemCount = 1 + Math.floor(rand() * 3);
      const items: PlannedSale['items'] = [];
      const used = new Set<string>();
      for (let k = 0; k < itemCount; k++) {
        const p = pool[Math.floor(rand() * pool.length)];
        if (used.has(p.sku)) continue;
        used.add(p.sku);
        const isDrink = p.categoryId === 'cat_drinks';
        items.push({ sku: p.sku, qty: 1 + (isDrink || rand() > 0.6 ? 1 : 0) });
      }
      const mode = modes[counter % modes.length];
      const txn = counter % 9 === 4;
      const customer = customers[counter % customers.length];
      plans.push({
        createdAt,
        items,
        mode,
        tableNo: mode === 'dine_in' ? String(1 + (counter % 8)) : '',
        customerName: mode === 'delivery' ? customer.name : '',
        customerAddress: mode === 'delivery' ? customer.address : '',
        cartDiscount: txn ? (counter % 2 === 0 ? { type: 'percent', value: 5 } : { type: 'fixed', value: 500 }) : null,
        payMethod: methods[counter % methods.length],
      });
      counter++;
    }
  }
  return plans;
}

/**
 * Load starter data on first launch. Returns false when the database already has data.
 * Sample sales are rung through the real completeSale logic so stock, audit and Z-report math match real use.
 */
export async function seedDatabase(now = new Date()): Promise<boolean> {
  // Web Locks serialise seeding across tabs when the browser supports it.
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('point-of-sale-seed', async () => seedDatabaseInner(now)) as unknown as Promise<boolean>;
  }
  return seedDatabaseInner(now);
}

async function seedDatabaseInner(now: Date): Promise<boolean> {
  const db = await getDb();
  const existing = await db.get('settings', 'app');
  if (existing) return false;

  const users = await buildUsers();
  const adminActor: Actor = { id: 'usr_admin', name: 'Robert (Owner)', role: 'admin' };
  const cashierActor: Actor = { id: 'usr_cashier', name: 'Kofi Boateng', role: 'cashier' };

  const tx = db.transaction(['settings', 'categories', 'modifiers', 'products', 'users', 'counters'], 'readwrite');
  await tx.objectStore('settings').put({ ...DEFAULT_SETTINGS });
  for (const c of CATEGORIES) await tx.objectStore('categories').put(c);
  for (const m of MODIFIERS) await tx.objectStore('modifiers').put(m);
  for (const p of PRODUCTS) {
    const nowIso = now.toISOString();
    const product: Product = {
      id: p.id,
      name: p.name,
      categoryId: p.categoryId,
      price: p.price,
      costPrice: p.costPrice,
      sku: p.sku,
      barcode: `200${p.sku.replace(/\D/g, '').padStart(7, '0')}`,
      trackStock: p.trackStock ?? true,
      stockQty: p.stockQty,
      lowStockThreshold: p.lowStockThreshold,
      modifierIds: p.modifierIds,
      emoji: p.emoji,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await tx.objectStore('products').put(product);
  }
  for (const u of users) await tx.objectStore('users').put(u);
  await tx.objectStore('counters').put({ name: 'receipt', value: 0 });
  await tx.done;

  // One historical shift covering the seeded week, closed and balanced.
  const openedAt = new Date(now);
  openedAt.setDate(openedAt.getDate() - 6);
  openedAt.setHours(8, 0, 0, 0);
  const shift = (await getOpenShift()) ?? (await openShift(20000, adminActor, openedAt.toISOString()));

  const productBySku = new Map(PRODUCTS.map((p) => [p.sku, p]));
  const modById = new Map(MODIFIERS.map((m) => [m.id, m]));
  const plans = planSeedSales(now);
  const momoPhones = ['0244123456', '0209876543', '0551234567'];
  let momoSeq = 1;

  for (let i = 0; i < plans.length; i++) {
    const plan = plans[i];
    const lines: CartLine[] = plan.items.map((it) => {
      const sp = productBySku.get(it.sku)!;
      const full = PRODUCTS.find((p) => p.id === sp.id)!;
      const product = {
        id: full.id,
        name: full.name,
        categoryId: full.categoryId,
        price: full.price,
        costPrice: full.costPrice,
        sku: full.sku,
        barcode: '',
        trackStock: full.trackStock ?? true,
        stockQty: 0,
        lowStockThreshold: full.lowStockThreshold,
        modifierIds: full.modifierIds,
        emoji: full.emoji,
        active: true,
        createdAt: '',
        updatedAt: '',
      };
      const mods = full.modifierIds
        .slice(0, 1)
        .filter(() => it.qty > 1 && i % 3 === 0)
        .map((id) => {
          const m = modById.get(id)!;
          return { id: m.id, name: m.name, priceDelta: m.priceDelta };
        });
      const line = cartLineFromProduct(product, mods, it.note ?? '', it.qty);
      return line;
    });
    // Trust the seeded price list, not the placeholder Product objects above.
    lines.forEach((l, idx) => {
      const full = productBySku.get(plan.items[idx].sku)!;
      l.unitPrice = full.price;
      l.costPrice = full.costPrice;
      l.categoryId = full.categoryId;
    });
    const settingsTaxBp = DEFAULT_SETTINGS.taxRateBp;
    const totals = computeTotals(lines, plan.cartDiscount, settingsTaxBp);
    let payments: Payment[];
    if (plan.payMethod === 'cash') {
      const tendered = Math.ceil(totals.total / 1000) * 1000;
      payments = [{ method: 'cash', amount: totals.total, tendered }];
    } else if (plan.payMethod === 'momo') {
      payments = [
        {
          method: 'momo',
          amount: totals.total,
          momoPhone: momoPhones[i % momoPhones.length],
          momoRef: `MOMO-${String(momoSeq++).padStart(5, '0')}`,
          momoStatus: 'confirmed',
        },
      ];
    } else {
      payments = [{ method: plan.payMethod, amount: totals.total, reference: `${plan.payMethod === 'card' ? 'POS' : 'TRF'}-${1000 + i}` }];
    }
    const sale: Sale = await completeSale({
      clientOrderId: `seed-sale-${i + 1}`,
      lines,
      cartDiscount: plan.cartDiscount,
      orderMode: plan.mode,
      tableNo: plan.tableNo,
      customerName: plan.customerName,
      customerAddress: plan.customerAddress,
      payments,
      actor: cashierActor,
      createdAt: plan.createdAt.toISOString(),
    });
    void sale;
    void formatReceiptNo;
  }

  // Cash movements (only when the drawer can absorb them).
  const preview = await previewZReport(shift.id, 0, 'guided');
  if (preview && preview.expectedCash > 8000) {
    const dropAt = new Date(now);
    dropAt.setDate(dropAt.getDate() - 2);
    dropAt.setHours(18, 0, 0, 0);
    await addCashMovement(shift.id, 'drop', 5000, 'Cash drop to safe', cashierActor);
    await addCashMovement(shift.id, 'payout', 1500, 'Ice delivery', cashierActor);
    // Backdate the movement timestamps to keep the seed history tidy.
    const tx2 = db.transaction('cashMovements', 'readwrite');
    const all = await tx2.store.getAll();
    for (const mv of all) {
      if (mv.shiftId === shift.id) await tx2.store.put({ ...mv, at: dropAt.toISOString() });
    }
    await tx2.done;
  }
  const finalPreview = await previewZReport(shift.id, 0, 'guided');
  const expected = finalPreview?.expectedCash ?? 20000;
  await closeShift(shift.id, expected, 'guided', adminActor);
  await addAudit(adminActor, 'seed', 'Starter data loaded with sample sales and a closed sample shift');
  return true;
}

export { newId };
