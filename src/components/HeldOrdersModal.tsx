import { useEffect, useState } from 'react';
import { GitMerge, Play, Scissors, Trash2 } from 'lucide-react';
import type { HeldOrder, Settings } from '../types';
import { computeTotals } from '../lib/cart';
import { formatMoney } from '../lib/money';
import { formatTime } from '../lib/dates';
import { ORDER_MODE_LABEL } from '../lib/receipt';
import { deleteHeldOrder, mergeHeldOrders, splitHeldOrder } from '../db/repo';
import { useApp } from '../state/AppContext';
import { ConfirmDialog, EmptyState, ErrorBanner, Modal } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  held: HeldOrder[];
  settings: Settings;
  onResume: (held: HeldOrder) => void;
  onChanged: () => void;
}

export function HeldOrdersModal({ open, onClose, held, settings, onResume, onChanged }: Props) {
  const { user, toast } = useApp();
  const [mode, setMode] = useState<'list' | 'merge' | 'split'>('list');
  const [target, setTarget] = useState<HeldOrder | null>(null);
  const [splitIds, setSplitIds] = useState<string[]>([]);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setMode('list');
      setTarget(null);
      setSplitIds([]);
      setDeleteId(null);
      setError(null);
    }
  }, [open]);

  const actor = user ? { id: user.id, name: user.name, role: user.role } : null;
  const m = (v: number) => formatMoney(v, settings.currencySymbol || '₵');

  const doMerge = async (source: HeldOrder) => {
    if (!actor || !target) return;
    setBusy(true);
    setError(null);
    try {
      const merged = await mergeHeldOrders(target.id, source.id, actor);
      toast(`Merged into ${merged.label}`);
      onChanged();
      setMode('list');
      setTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Merge failed');
    } finally {
      setBusy(false);
    }
  };

  const doSplit = async () => {
    if (!actor || !target) return;
    setBusy(true);
    setError(null);
    try {
      const res = await splitHeldOrder(target.id, splitIds, actor);
      toast(`Moved ${splitIds.length} item(s) to "${res.split.label}"`);
      onChanged();
      setMode('list');
      setTarget(null);
      setSplitIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Split failed');
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    if (!deleteId) return;
    setBusy(true);
    try {
      await deleteHeldOrder(deleteId);
      toast('Held order deleted', 'info');
      setDeleteId(null);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const totalOf = (h: HeldOrder) => computeTotals(h.lines, h.cartDiscount, settings.taxRateBp).total;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={mode === 'list' ? 'Held tabs & parked orders' : mode === 'merge' ? `Merge into "${target?.label}"` : `Split "${target?.label}"`}
        subtitle={mode === 'list' ? 'Resume a table tab, merge two bills, or split items onto a new tab.' : undefined}
        size="lg"
        footer={
          mode !== 'list' ? (
            <>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setMode('list');
                  setTarget(null);
                  setSplitIds([]);
                  setError(null);
                }}
              >
                Back
              </button>
              {mode === 'split' && (
                <button type="button" className="btn btn-primary" disabled={busy || splitIds.length === 0} onClick={() => void doSplit()} data-testid="do-split">
                  Move {splitIds.length} item(s) to new tab
                </button>
              )}
            </>
          ) : (
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          )
        }
      >
        {error && <div className="mb-3"><ErrorBanner message={error} /></div>}
        {mode === 'list' && (
          <>
            {held.length === 0 ? (
              <EmptyState title="No held orders" text="Park a table tab from the register with the Hold / Park button." />
            ) : (
              <ul className="flex flex-col gap-2.5">
                {held.map((h) => (
                  <li key={h.id} className="rounded-2xl border border-line bg-card p-3.5" data-testid="held-order">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold">{h.label}</div>
                        <div className="text-xs text-muted">
                          {ORDER_MODE_LABEL[h.orderMode]}
                          {h.tableNo ? ` · Table ${h.tableNo}` : ''} · {h.lines.reduce((a, l) => a + l.qty, 0)} items · {formatTime(h.updatedAt)} · {h.createdByName}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-extrabold tabular-nums text-brand">{m(totalOf(h))}</div>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => onResume(h)} data-testid={`resume-${h.id}`}>
                        <Play size={14} /> Resume
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setTarget(h);
                          setMode('merge');
                        }}
                      >
                        <GitMerge size={14} /> Merge…
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setTarget(h);
                          setSplitIds([]);
                          setMode('split');
                        }}
                      >
                        <Scissors size={14} /> Split…
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm text-bad" onClick={() => setDeleteId(h.id)} aria-label={`Delete ${h.label}`}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {mode === 'merge' && target && (
          <>
            {held.filter((h) => h.id !== target.id).length === 0 ? (
              <EmptyState title="No other tabs to merge" text="Hold another order first, then merge it into this one." />
            ) : (
              <ul className="flex flex-col gap-2">
                {held
                  .filter((h) => h.id !== target.id)
                  .map((h) => (
                    <li key={h.id}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-card px-3.5 py-3 text-left transition hover:border-brand"
                        disabled={busy}
                        onClick={() => void doMerge(h)}
                      >
                        <span>
                          <span className="block font-semibold">{h.label}</span>
                          <span className="text-xs text-muted">{h.lines.reduce((a, l) => a + l.qty, 0)} items · {m(totalOf(h))}</span>
                        </span>
                        <span className="btn btn-sm pointer-events-none">
                          <GitMerge size={14} /> Merge this in
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </>
        )}

        {mode === 'split' && target && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted">Tick the items to move onto a new separate tab. The rest stay on “{target.label}”.</p>
            {target.lines.map((line) => {
              const checked = splitIds.includes(line.lineId);
              return (
                <label key={line.lineId} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 ${checked ? 'border-brand bg-brand/10' : 'border-line bg-card'}`}>
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-brand"
                    checked={checked}
                    onChange={(e) => setSplitIds((ids) => (e.target.checked ? [...ids, line.lineId] : ids.filter((x) => x !== line.lineId)))}
                  />
                  <span className="flex-1 text-sm font-medium">
                    {line.qty} × {line.name}
                    {line.modifiers.length > 0 && <span className="text-muted"> ({line.modifiers.map((x) => x.name).join(', ')})</span>}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={deleteId !== null}
        title="Delete held order?"
        message="This removes the parked order. It does not affect any sale."
        confirmLabel="Delete"
        danger
        busy={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void doDelete()}
      />
    </>
  );
}
