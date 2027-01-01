import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AuditRecord,
  CashMovement,
  Category,
  Counter,
  HeldOrder,
  Modifier,
  Product,
  Refund,
  Sale,
  Settings,
  Shift,
  StockAdjustment,
  User,
} from '../types';

export interface PosDB extends DBSchema {
  settings: { key: string; value: Settings };
  categories: { key: string; value: Category };
  modifiers: { key: string; value: Modifier };
  products: { key: string; value: Product; indexes: { byCategory: string } };
  users: { key: string; value: User };
  sales: {
    key: string;
    value: Sale;
    indexes: { byCreatedAt: string; byShift: string; byClientOrderId: string; byStatus: string };
  };
  refunds: { key: string; value: Refund; indexes: { byAt: string; byShift: string; bySale: string } };
  shifts: { key: string; value: Shift; indexes: { byStatus: string; byOpenedAt: string } };
  cashMovements: { key: string; value: CashMovement; indexes: { byShift: string } };
  stockAdjustments: { key: string; value: StockAdjustment; indexes: { byProduct: string; byAt: string } };
  heldOrders: { key: string; value: HeldOrder };
  audit: { key: string; value: AuditRecord; indexes: { byAt: string } };
  counters: { key: string; value: Counter };
}

export const DB_VERSION = 1;
export const DEFAULT_DB_NAME = 'point-of-sale';

let dbName = DEFAULT_DB_NAME;
let dbPromise: Promise<IDBPDatabase<PosDB>> | null = null;

export function openPosDb(name = dbName): Promise<IDBPDatabase<PosDB>> {
  return openDB<PosDB>(name, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('categories')) db.createObjectStore('categories', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('modifiers')) db.createObjectStore('modifiers', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('products')) {
        const s = db.createObjectStore('products', { keyPath: 'id' });
        s.createIndex('byCategory', 'categoryId');
      }
      if (!db.objectStoreNames.contains('users')) db.createObjectStore('users', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('sales')) {
        const s = db.createObjectStore('sales', { keyPath: 'id' });
        s.createIndex('byCreatedAt', 'createdAt');
        s.createIndex('byShift', 'shiftId');
        s.createIndex('byClientOrderId', 'clientOrderId');
        s.createIndex('byStatus', 'status');
      }
      if (!db.objectStoreNames.contains('refunds')) {
        const s = db.createObjectStore('refunds', { keyPath: 'id' });
        s.createIndex('byAt', 'at');
        s.createIndex('byShift', 'shiftId');
        s.createIndex('bySale', 'saleId');
      }
      if (!db.objectStoreNames.contains('shifts')) {
        const s = db.createObjectStore('shifts', { keyPath: 'id' });
        s.createIndex('byStatus', 'status');
        s.createIndex('byOpenedAt', 'openedAt');
      }
      if (!db.objectStoreNames.contains('cashMovements')) {
        const s = db.createObjectStore('cashMovements', { keyPath: 'id' });
        s.createIndex('byShift', 'shiftId');
      }
      if (!db.objectStoreNames.contains('stockAdjustments')) {
        const s = db.createObjectStore('stockAdjustments', { keyPath: 'id' });
        s.createIndex('byProduct', 'productId');
        s.createIndex('byAt', 'at');
      }
      if (!db.objectStoreNames.contains('heldOrders')) db.createObjectStore('heldOrders', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('audit')) {
        const s = db.createObjectStore('audit', { keyPath: 'id' });
        s.createIndex('byAt', 'at');
      }
      if (!db.objectStoreNames.contains('counters')) db.createObjectStore('counters', { keyPath: 'name' });
    },
  });
}

export function getDb(): Promise<IDBPDatabase<PosDB>> {
  if (!dbPromise) dbPromise = openPosDb(dbName);
  return dbPromise;
}

export async function closeDb(): Promise<void> {
  if (dbPromise) {
    try {
      const db = await dbPromise;
      db.close();
    } catch {
      // ignore
    }
    dbPromise = null;
  }
}

/** Point the app at another database name (used by tests). Closes any open connection first. */
export async function useDbName(name: string): Promise<void> {
  await closeDb();
  dbName = name;
}

export async function destroyDb(name = dbName): Promise<void> {
  if (name === dbName) await closeDb();
  await deleteDB(name);
}
