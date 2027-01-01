import { getDb } from './db';
import { addAudit, type Actor } from './repo';
import { seedDatabase } from './seed';
import type { BackupFile } from '../types';

const DATA_KEYS = [
  'settings',
  'categories',
  'modifiers',
  'products',
  'users',
  'sales',
  'refunds',
  'shifts',
  'cashMovements',
  'stockAdjustments',
  'heldOrders',
  'audit',
  'counters',
] as const;

type DataKey = (typeof DATA_KEYS)[number];

export async function exportBackup(): Promise<BackupFile> {
  const db = await getDb();
  const tx = db.transaction([...DATA_KEYS], 'readonly');
  const data = {
    settings: await tx.objectStore('settings').getAll(),
    categories: await tx.objectStore('categories').getAll(),
    modifiers: await tx.objectStore('modifiers').getAll(),
    products: await tx.objectStore('products').getAll(),
    users: await tx.objectStore('users').getAll(),
    sales: await tx.objectStore('sales').getAll(),
    refunds: await tx.objectStore('refunds').getAll(),
    shifts: await tx.objectStore('shifts').getAll(),
    cashMovements: await tx.objectStore('cashMovements').getAll(),
    stockAdjustments: await tx.objectStore('stockAdjustments').getAll(),
    heldOrders: await tx.objectStore('heldOrders').getAll(),
    audit: await tx.objectStore('audit').getAll(),
    counters: await tx.objectStore('counters').getAll(),
  };
  await tx.done;
  return {
    app: 'Point of Sale',
    version: 1,
    exportedAt: new Date().toISOString(),
    data,
  };
}

export function backupToJson(backup: BackupFile): string {
  return JSON.stringify(backup, null, 2);
}

/** Validate a backup string and return the parsed backup. Throws a readable error when invalid. */
export function parseBackup(jsonText: string): BackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('Backup file is empty or invalid.');
  const backup = parsed as Partial<BackupFile>;
  if (backup.app !== 'Point of Sale') throw new Error('This file was not created by Point of Sale.');
  if (!backup.data || typeof backup.data !== 'object') throw new Error('Backup file has no data section.');
  for (const key of DATA_KEYS) {
    const val = (backup.data as Record<string, unknown>)[key];
    if (!Array.isArray(val)) throw new Error(`Backup is missing the \"${key}\" list.`);
  }
  const data = backup.data;
  if (data.settings.length !== 1 || typeof data.settings[0].businessName !== 'string') {
    throw new Error('Backup settings are invalid.');
  }
  if (!data.users.some((u) => u.role === 'admin' && u.active)) {
    throw new Error('Backup must contain at least one active admin account.');
  }
  for (const key of ['sales', 'products', 'users', 'shifts', 'categories'] as const) {
    for (const row of data[key]) {
      if (!row || typeof (row as { id?: string }).id !== 'string' || (row as { id?: string }).id === '') {
        throw new Error(`Backup has an invalid entry in \"${key}\".`);
      }
    }
  }
  for (const row of data.counters) {
    if (!row || typeof row.name !== 'string' || typeof row.value !== 'number') {
      throw new Error('Backup has an invalid entry in \"counters\".');
    }
  }
  for (const key of ['refunds', 'cashMovements', 'stockAdjustments', 'heldOrders', 'audit', 'modifiers'] as const) {
    for (const row of data[key]) {
      if (!row || typeof (row as { id?: string }).id !== 'string' || (row as { id?: string }).id === '') {
        throw new Error(`Backup has an invalid entry in \"${key}\".`);
      }
    }
  }
  for (const s of data.sales) {
    if (typeof s.total !== 'number' || !Number.isInteger(s.total) || typeof s.receiptNo !== 'string') {
      throw new Error('Backup has a sale with invalid totals.');
    }
  }
  return { app: 'Point of Sale', version: 1, exportedAt: backup.exportedAt ?? new Date().toISOString(), data };
}

export async function restoreBackup(jsonText: string, actor: Actor): Promise<BackupFile> {
  const backup = parseBackup(jsonText);
  const db = await getDb();
  const tx = db.transaction([...DATA_KEYS], 'readwrite');
  for (const key of DATA_KEYS) {
    const store = tx.objectStore(key as DataKey) as unknown as {
      clear(): Promise<void>;
    };
    await store.clear();
  }
  await tx.objectStore('settings').put(backup.data.settings[0]);
  for (const c of backup.data.categories) await tx.objectStore('categories').put(c);
  for (const m of backup.data.modifiers) await tx.objectStore('modifiers').put(m);
  for (const p of backup.data.products) await tx.objectStore('products').put(p);
  for (const u of backup.data.users) await tx.objectStore('users').put(u);
  for (const s of backup.data.sales) await tx.objectStore('sales').put(s);
  for (const r of backup.data.refunds) await tx.objectStore('refunds').put(r);
  for (const s of backup.data.shifts) await tx.objectStore('shifts').put(s);
  for (const m of backup.data.cashMovements) await tx.objectStore('cashMovements').put(m);
  for (const a of backup.data.stockAdjustments) await tx.objectStore('stockAdjustments').put(a);
  for (const h of backup.data.heldOrders) await tx.objectStore('heldOrders').put(h);
  for (const a of backup.data.audit) await tx.objectStore('audit').put(a);
  for (const c of backup.data.counters) await tx.objectStore('counters').put(c);
  await tx.objectStore('audit').put({
    id: `aud_restore_${Date.now()}`,
    at: new Date().toISOString(),
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'restore',
    summary: `${actor.name} restored a backup from ${backup.exportedAt}`,
  });
  await tx.done;
  return backup;
}

/** Wipe every store, then reload starter data. */
export async function factoryReset(actor: Actor): Promise<void> {
  const db = await getDb();
  const tx = db.transaction([...DATA_KEYS], 'readwrite');
  for (const key of DATA_KEYS) {
    const store = tx.objectStore(key as DataKey) as unknown as { clear(): Promise<void> };
    await store.clear();
  }
  await tx.done;
  const seeded = await seedDatabase(new Date());
  if (!seeded) throw new Error('Factory reset could not reload starter data');
  await addAudit(
    { ...actor, role: actor.role },
    'factory_reset',
    `${actor.name} reset the system to factory data`
  );
}
