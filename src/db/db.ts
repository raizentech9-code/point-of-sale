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

export const DEFAULT_DB_NAME = 'point-of-sale';

let dbName = DEFAULT_DB_NAME;

export function useDbName(name: string): void {
  dbName = name;
}

export function currentDbName(): string {
  return dbName;
}

export interface PosDB extends DBSchema {
  settings: { key: string; value: Settings };
  categories: { key: string; value: Category };
  modifiers: { key: string; value: Modifier };
  products: { key: string; value: Product };
  users: { key: string; value: User };
  sales: { key: string; value: Sale; indexes: { 'by-createdAt': string; 'by-shiftId': string; 'by-clientOrderId': string } };
  refunds: { key: string; value: Refund; indexes: { 'by-at': string; 'by-saleId': string; 'by-shiftId': string } };
  shifts: { key: string; value: Shift; indexes: { 'by-openedAt': string; 'by-status': string } };
  cashMovements: { key: string; value: CashMovement; indexes: { 'by-shiftId': string; 'by-at': string } };
  stockAdjustments: { key: string; value: StockAdjustment; indexes: { 'by-productId': string; 'by-at': string } };
  heldOrders: { key: string; value: HeldOrder; indexes: { 'by-updatedAt': string } };
  audit: { key: string; value: AuditRecord; indexes: { 'by-at': string } };
  counters: { key: string; value: Counter };
}

let dbPromise: Promise<IDBPDatabase<PosDB>> | null = null;
let dbPromiseName = '';

export function openPosDb(name = dbName): Promise<IDBPDatabase<PosDB>> {
  if (dbPromise && dbPromiseName === name) return dbPromise;
  dbPromiseName = name;
  dbPromise = openDB<PosDB>(name, 1, {
    upgrade(db) {
      db.createObjectStore('settings', { keyPath: 'id' });
      db.createObjectStore('categories', { keyPath: 'id' });
      db.createObjectStore('modifiers', { keyPath: 'id' });
      db.createObjectStore('products', { keyPath: 'id' });
      db.createObjectStore('users', { keyPath: 'id' });

      const sales = db.createObjectStore('sales', { keyPath: 'id' });
      sales.createIndex('by-createdAt', 'createdAt');
      sales.createIndex('by-shiftId', 'shiftId');
      sales.createIndex('by-clientOrderId', 'clientOrderId', { unique: true });

      const refunds = db.createObjectStore('refunds', { keyPath: 'id' });
      refunds.createIndex('by-at', 'at');
      refunds.createIndex('by-saleId', 'saleId');
      refunds.createIndex('by-shiftId', 'shiftId');

      const shifts = db.createObjectStore('shifts', { keyPath: 'id' });
      shifts.createIndex('by-openedAt', 'openedAt');
      shifts.createIndex('by-status', 'status');

      const cashMovements = db.createObjectStore('cashMovements', { keyPath: 'id' });
      cashMovements.createIndex('by-shiftId', 'shiftId');
      cashMovements.createIndex('by-at', 'at');

      const stockAdjustments = db.createObjectStore('stockAdjustments', { keyPath: 'id' });
      stockAdjustments.createIndex('by-productId', 'productId');
      stockAdjustments.createIndex('by-at', 'at');

      const heldOrders = db.createObjectStore('heldOrders', { keyPath: 'id' });
      heldOrders.createIndex('by-updatedAt', 'updatedAt');

      const audit = db.createObjectStore('audit', { keyPath: 'id' });
      audit.createIndex('by-at', 'at');

      db.createObjectStore('counters', { keyPath: 'name' });
    },
    blocked() {
      console.warn('Point of Sale database upgrade is blocked by another open tab.');
    },
  });
  return dbPromise;
}

export async function closePosDb(): Promise<void> {
  if (!dbPromise) return;
  const p = dbPromise;
  dbPromise = null;
  dbPromiseName = '';
  try {
    const db = await p;
    db.close();
  } catch {
    // ignore
  }
}

export async function destroyDb(name = dbName): Promise<void> {
  await closePosDb();
  await deleteDB(name).catch(() => undefined);
}

export async function resetDb(): Promise<void> {
  await destroyDb(dbName);
  await openPosDb();
}
