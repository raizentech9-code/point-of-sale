import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, RotateCcw, Search, Undo2 } from 'lucide-react';
import type { Sale } from '../types';
import { useApp } from '../state/AppContext';
import { listRefunds, listSales, refundSale } from '../db/repo';
import { canRefund } from '../lib/permissions';
import { formatMoney } from '../lib/money';
import { formatDateTime } from '../lib/dates';
import { PAYMENT_LABEL, orderReference } from '../lib/receipt';
import { summarizeSales } from '../db/auditCore';
import { ReceiptModal } from '../components/Receipt';
import { EmptyState, ErrorBanner, Modal } from '../components/ui';

const STATUS_STYLE: Record<string, string> = {
  completed: 'bg-good/15 text-good',
  refunded: 'bg-bad/15 text-bad',
  voided: 'bg-warn/15 text-warn',
};

export function OrdersPage() {
  const { settings, user, revision, refresh, toast } = useApp();
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);
  const [sales, setSales] = useState<Sale[]>([]);
  const [refunds, setRefunds] = useState<Awaited<ReturnType<typeof listRefunds>>>([]);
  const [filter, setFilter] = useState<'all' | 'completed' | 'refunded' | 'voided'>('all');
  const [search, setSearch] = useState('');
  const [viewSale, setViewSale] = useState<Sale | null>(null);
  const [actionSale, setActionSale] = useState<Sale | null>(null);
  const [kind, setKind] = useState<'refund' | 'void'>('refund');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [s, r] = await Promise.all([listSales(), listRefunds()]);
    setSales(s);
    setRefunds(r);
  }, []);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const allowRefund = canRefund(user?.role);
  const summary = useMemo(() => summarizeSales(sales, refunds), [sales, refunds]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales
      .filter((s) => filter === 'all' || s.status === filter)
      .filter(
        (s) =>
          !q ||
          s.receiptNo.toLowerCase().includes(q) ||
          s.cashierName.toLowerCase().includes(q) ||
          orderReference(s).toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q)
      );
  }, [sales, filter, search]);

  const openAction = (sale: Sale, k: 'refund' | 'void') => {
    setActionSale(sale);
    setKind(k);
    setReason('');
    setError(null);
  };

  const confirmAction = async () => {
    if (!actionSale || !user || busy) return;
    if (!reason.trim()) {
      setError('Enter a reason. It is written to the audit log.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await refundSale(actionSale.id, { id: user.id, name: user.name, role: user.role }, reason, kind);
      toast(`${kind === 'void' ? 'Voided' : 'Refunded'} ${res.receiptNo} — ${m(res.amount)} reversed, stock restored`);
      setActionSale(null);
      await load();
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Sales & receipts</h1>
          <p className="text-sm text-muted">
            {sales.length} sales · {refunds.length} reversal{refunds.length === 1 ? '' : 's'} · Net {m(summary.netSales)} after refunds
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            className="input pl-9"
            placeholder="Search receipt, cashier, table…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search sales"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['all', 'completed', 'refunded', 'voided'] as const).map((f) => (
          <button key={f} type="button" className={`chip min-h-[44px] px-4 text-sm capitalize ${filter === f ? 'chip-active' : ''}`} onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState title="No sales found" text="Sales you complete on the register appear here with their receipts." />
      ) : (
        <div className="card overflow-hidden">
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse">
              <thead className="border-b border-line bg-card/60">
                <tr>
                  <th className="table-th">Receipt</th>
                  <th className="table-th">Date & time</th>
                  <th className="table-th">Cashier</th>
                  <th className="table-th">Order</th>
                  <th className="table-th">Payment</th>
                  <th className="table-th text-right">Total</th>
                  <th className="table-th">Status</th>
                  <th className="table-th text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => (
                  <tr key={s.id} className="border-b border-line/60 last:border-0 hover:bg-card/50" data-testid={`sale-row-${s.receiptNo}`}>
                    <td className="table-td font-mono font-bold">{s.receiptNo}</td>
                    <td className="table-td whitespace-nowrap text-muted">{formatDateTime(s.createdAt)}</td>
                    <td className="table-td">{s.cashierName}</td>
                    <td className="table-td">{orderReference(s)}</td>
                    <td className="table-td text-xs text-muted">{s.payments.map((p) => `${PAYMENT_LABEL[p.method]}${p.momoStatus === 'pending' ? ' (pending)' : ''}`).join(' + ')}</td>
                    <td className="table-td text-right font-bold tabular-nums">{m(s.total)}</td>
                    <td className="table-td">
                      <span className={`badge ${STATUS_STYLE[s.status]}`}>{s.status}</span>
                    </td>
                    <td className="table-td">
                      <div className="flex justify-end gap-1">
                        <button type="button" className="btn btn-sm" onClick={() => setViewSale(s)} aria-label={`View receipt ${s.receiptNo}`}>
                          <Eye size={15} /> Receipt
                        </button>
                        {allowRefund && s.status === 'completed' && (
                          <>
                            <button type="button" className="btn btn-sm" onClick={() => openAction(s, 'refund')} data-testid={`refund-${s.receiptNo}`}>
                              <RotateCcw size={14} /> Refund
                            </button>
                            <button type="button" className="btn btn-danger btn-sm" onClick={() => openAction(s, 'void')} data-testid={`void-${s.receiptNo}`}>
                              <Undo2 size={14} /> Void
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="divide-y divide-line md:hidden">
            {visible.map((s) => (
              <li key={s.id} className="flex flex-col gap-2 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-sm font-bold">{s.receiptNo}</div>
                    <div className="text-xs text-muted">
                      {formatDateTime(s.createdAt)} · {s.cashierName}
                    </div>
                    <div className="text-xs text-muted">
                      {orderReference(s)} · {s.payments.map((p) => PAYMENT_LABEL[p.method]).join(' + ')}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-extrabold tabular-nums">{m(s.total)}</div>
                    <span className={`badge ${STATUS_STYLE[s.status]}`}>{s.status}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn btn-sm" onClick={() => setViewSale(s)}>
                    <Eye size={15} /> Receipt
                  </button>
                  {allowRefund && s.status === 'completed' && (
                    <>
                      <button type="button" className="btn btn-sm" onClick={() => openAction(s, 'refund')}>
                        <RotateCcw size={14} /> Refund
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => openAction(s, 'void')}>
                        <Undo2 size={14} /> Void
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!allowRefund && (
        <p className="text-xs text-muted">Refunds and voids need a manager or owner PIN. You can still view and reprint receipts.</p>
      )}

      <Modal
        open={actionSale !== null}
        onClose={() => {
          if (!busy) setActionSale(null);
        }}
        title={kind === 'void' ? 'Void sale' : 'Refund sale'}
        subtitle={actionSale ? `${actionSale.receiptNo} · ${m(actionSale.total)} · ${actionSale.items.reduce((a, i) => a + i.qty, 0)} items` : undefined}
        size="sm"
        onSubmit={() => void confirmAction()}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setActionSale(null)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className={`btn ${kind === 'void' ? 'btn-danger' : 'btn-primary'}`} disabled={busy} data-testid="confirm-reversal">
              {busy ? 'Working…' : kind === 'void' ? 'Confirm void' : 'Confirm refund'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <ErrorBanner message={error} />
          <div className="inline-flex w-fit rounded-xl border border-line bg-surface p-1">
            <button type="button" className={`min-h-[44px] rounded-lg px-4 text-sm font-bold ${kind === 'refund' ? 'bg-brand text-brand-ink' : 'text-muted'}`} onClick={() => setKind('refund')}>
              Refund
            </button>
            <button type="button" className={`min-h-[44px] rounded-lg px-4 text-sm font-bold ${kind === 'void' ? 'bg-bad text-white' : 'text-muted'}`} onClick={() => setKind('void')}>
              Void
            </button>
          </div>
          <p className="text-sm text-muted">
            {kind === 'void'
              ? 'Void reverses the whole sale, restores stock and removes it from net sales. Use it for a sale rung up by mistake.'
              : 'Refund reverses the whole sale, restores stock and removes it from net sales. Use it when a customer returns the order.'}
          </p>
          <div>
            <label className="label" htmlFor="reversal-reason">
              Reason (required)
            </label>
            <input
              id="reversal-reason"
              data-testid="reversal-reason"
              className="input"
              placeholder={kind === 'void' ? 'e.g. Wrong table, entered twice' : 'e.g. Cold food, customer complaint'}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          </div>
          <div className="rounded-xl bg-bg px-3.5 py-2.5 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Amount to reverse</span>
              <span className="font-bold tabular-nums">{m(actionSale?.total ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Refund method(s)</span>
              <span className="font-semibold">{(actionSale?.payments ?? []).map((p) => PAYMENT_LABEL[p.method]).join(' + ')}</span>
            </div>
            {actionSale && actionSale.payments.some((p) => p.method === 'cash') && (
              <div className="mt-1 text-xs text-warn">Pay the cash part back from the drawer. The Z-report expected cash will drop by that amount.</div>
            )}
          </div>
          <div className="text-xs text-muted">Stock is restored for every tracked item. The action and reason go to the audit log.</div>
        </div>
      </Modal>

      <ReceiptModal sale={viewSale} open={viewSale !== null} onClose={() => setViewSale(null)} title="Receipt" />
    </div>
  );
}
