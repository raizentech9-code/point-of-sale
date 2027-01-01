import { useCallback, useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { AuditRecord } from '../types';
import { useApp } from '../state/AppContext';
import { listAudit } from '../db/repo';
import { formatDateTime } from '../lib/dates';
import { EmptyState } from '../components/ui';

const FILTERS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'void', label: 'Voids' },
  { value: 'refund', label: 'Refunds' },
  { value: 'discount', label: 'Discounts' },
  { value: 'price_edit', label: 'Price edits' },
  { value: 'shift_override', label: 'Shift overrides' },
  { value: 'stock_adjust', label: 'Stock changes' },
  { value: 'settings_update', label: 'Settings' },
  { value: 'restore', label: 'Restores' },
];

const ACTION_STYLE: Record<string, string> = {
  void: 'bg-warn/15 text-warn',
  refund: 'bg-bad/15 text-bad',
  discount: 'bg-brand/15 text-brand',
  price_edit: 'bg-accent/15 text-accent',
  shift_override: 'bg-warn/15 text-warn',
  shift_close: 'bg-surface text-muted',
  shift_open: 'bg-surface text-muted',
  stock_adjust: 'bg-accent/15 text-accent',
  settings_update: 'bg-accent/15 text-accent',
  restore: 'bg-brand/15 text-brand',
  factory_reset: 'bg-bad/15 text-bad',
  sale: 'bg-good/15 text-good',
  cash_drop: 'bg-surface text-muted',
  cash_payout: 'bg-surface text-muted',
};

export function AuditPage() {
  const { revision } = useApp();
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setRecords(await listAudit(1000));
  }, []);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .filter((r) => filter === 'all' || r.action === filter)
      .filter((r) => !q || r.summary.toLowerCase().includes(q) || r.actorName.toLowerCase().includes(q));
  }, [records, filter, search]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Audit log</h1>
          <p className="text-sm text-muted">Voids, refunds, discounts, price edits, stock changes and shift overrides. Newest first.</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input pl-9" placeholder="Search log…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search audit log" />
        </div>
      </div>

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {FILTERS.map((f) => (
          <button key={f.value} type="button" className={`chip min-h-[44px] shrink-0 px-4 text-sm ${filter === f.value ? 'chip-active' : ''}`} onClick={() => setFilter(f.value)}>
            {f.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState title="No matching log entries" text="Try another filter or clear the search." />
      ) : (
        <div className="card overflow-hidden">
          <ul className="divide-y divide-line/70">
            {visible.map((r) => (
              <li key={r.id} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                <div className="w-36 shrink-0 text-xs tabular-nums text-muted">{formatDateTime(r.at)}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`badge ${ACTION_STYLE[r.action] ?? 'bg-surface text-muted'}`}>{r.action.replace('_', ' ')}</span>
                    <span className="text-sm font-semibold">{r.actorName}</span>
                    <span className="text-[11px] uppercase tracking-wide text-muted">{r.actorRole}</span>
                  </div>
                  <div className="mt-1 text-sm text-ink/90">{r.summary}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted">Showing {visible.length} of {records.length} entries (latest 1000 kept on this device).</p>
    </div>
  );
}
