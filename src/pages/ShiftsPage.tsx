import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Clock, Lock, Printer, Unlock } from 'lucide-react';
import type { CashMovement, PaymentMethod, Shift, ZReport } from '../types';
import { useApp } from '../state/AppContext';
import {
  addCashMovement,
  closeShift,
  getOpenShift,
  listCashMovements,
  listShifts,
  openShift,
  previewZReport,
  type Actor,
} from '../db/repo';
import { formatMoney, parseAmount } from '../lib/money';
import { formatDateTime } from '../lib/dates';
import { PAYMENT_LABEL } from '../lib/receipt';
import { EmptyState, ErrorBanner, Modal, Segmented } from '../components/ui';

const METHODS: PaymentMethod[] = ['cash', 'momo', 'card', 'bank'];

export function ShiftsPage() {
  const { settings, user, revision, refresh, toast } = useApp();
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);
  const actor: Actor | null = user ? { id: user.id, name: user.name, role: user.role } : null;

  const [open, setOpen] = useState<Shift | undefined>(undefined);
  const [live, setLive] = useState<ZReport | null>(null);
  const [movements, setMovements] = useState<CashMovement[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [floatStr, setFloatStr] = useState('200.00');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [moveType, setMoveType] = useState<'drop' | 'payout' | null>(null);
  const [moveAmount, setMoveAmount] = useState('');
  const [moveReason, setMoveReason] = useState('');
  const [moveError, setMoveError] = useState<string | null>(null);

  const [closeOpen, setCloseOpen] = useState(false);
  const [countMode, setCountMode] = useState<'guided' | 'blind'>('guided');
  const [countedStr, setCountedStr] = useState('');
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeExpected, setCloseExpected] = useState(0);

  const [zView, setZView] = useState<ZReport | null>(null);

  const load = useCallback(async () => {
    const shift = await getOpenShift();
    setOpen(shift);
    if (shift) {
      const [report, moves] = await Promise.all([previewZReport(shift.id, 0, 'guided'), listCashMovements(shift.id)]);
      setLive(report);
      setMovements(moves);
    } else {
      setLive(null);
      setMovements([]);
    }
    setShifts(await listShifts());
  }, []);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const history = useMemo(() => shifts.filter((s) => s.status === 'closed' || s.id !== open?.id), [shifts, open]);

  const handleOpen = async () => {
    if (!actor || busy) return;
    setError(null);
    const amount = parseAmount(floatStr);
    if (amount === null || amount < 0) {
      setError('Enter a valid starting float, e.g. 200 or 200.00');
      return;
    }
    setBusy(true);
    try {
      const shift = await openShift(amount, actor);
      toast(`Shift opened with float ${m(shift.openingFloat)}`);
      setFloatStr('200.00');
      refresh();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open shift');
    } finally {
      setBusy(false);
    }
  };

  const handleMovement = async () => {
    if (!actor || !open || !moveType || busy) return;
    setMoveError(null);
    const amount = parseAmount(moveAmount);
    if (amount === null || amount <= 0) {
      setMoveError('Enter an amount more than zero');
      return;
    }
    if (!moveReason.trim()) {
      setMoveError('A reason is required');
      return;
    }
    setBusy(true);
    try {
      await addCashMovement(open.id, moveType, amount, moveReason.trim(), actor);
      toast(`${moveType === 'drop' ? 'Cash drop' : 'Paid out'} ${m(amount)} recorded`);
      setMoveType(null);
      setMoveAmount('');
      setMoveReason('');
      refresh();
      await load();
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  const openCloseModal = async () => {
    if (!open) return;
    const report = await previewZReport(open.id, 0, 'guided');
    setCloseExpected(report?.expectedCash ?? 0);
    setCountMode('guided');
    setCountedStr('');
    setCloseError(null);
    setCloseOpen(true);
  };

  const countedValue = parseAmount(countedStr);
  const overShortPreview = countedValue === null ? null : countedValue - closeExpected;

  const handleClose = async () => {
    if (!actor || !open || busy) return;
    setCloseError(null);
    if (countedValue === null || countedValue < 0) {
      setCloseError('Enter the cash you counted, e.g. 530.50');
      return;
    }
    if (countMode === 'blind' && !countedStr.trim()) {
      setCloseError('Enter the counted cash');
      return;
    }
    setBusy(true);
    try {
      const report = await closeShift(open.id, countedValue, countMode, actor);
      setCloseOpen(false);
      setZView(report);
      toast(
        report.overShort === 0
          ? 'Shift closed and balanced to the pesewa'
          : report.overShort > 0
            ? `Shift closed: over by ${m(report.overShort)}`
            : `Shift closed: short by ${m(-report.overShort)}`,
        report.overShort === 0 ? 'success' : 'info'
      );
      refresh();
      await load();
    } catch (err) {
      setCloseError(err instanceof Error ? err.message : 'Could not close shift');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Shifts & cash drawer</h1>
        <p className="text-sm text-muted">Open a shift before selling. Close it with a Z-report and a cash count.</p>
      </div>

      {!open ? (
        <div className="card max-w-xl p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand/15 text-brand">
              <Unlock size={20} />
            </span>
            <div>
              <h2 className="font-bold">No shift is open</h2>
              <p className="text-xs text-muted">Count the cash in the drawer and enter it as the starting float.</p>
            </div>
          </div>
          <ErrorBanner message={error} />
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="label" htmlFor="float">
                Starting float ({sym})
              </label>
              <input id="float" data-testid="opening-float" className="input text-lg font-bold tabular-nums" inputMode="decimal" value={floatStr} onChange={(e) => setFloatStr(e.target.value)} />
            </div>
            <button type="button" className="btn btn-primary min-h-[48px] sm:w-44" onClick={() => void handleOpen()} disabled={busy} data-testid="open-shift">
              <Unlock size={18} /> {busy ? 'Opening…' : 'Open shift'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-good/15 text-good">
                  <Clock size={21} />
                </span>
                <div>
                  <h2 className="font-bold">Shift open</h2>
                  <p className="text-xs text-muted">
                    Opened {formatDateTime(open.openedAt)} by {open.openedByName} · float {m(open.openingFloat)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn" onClick={() => { setMoveType('drop'); setMoveAmount(''); setMoveReason(''); setMoveError(null); }} data-testid="cash-drop">
                  <ArrowDownToLine size={16} /> Cash drop
                </button>
                <button type="button" className="btn" onClick={() => { setMoveType('payout'); setMoveAmount(''); setMoveReason(''); setMoveError(null); }} data-testid="paid-out">
                  <ArrowUpFromLine size={16} /> Paid out
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void openCloseModal()} data-testid="close-shift">
                  <Lock size={16} /> Close shift
                </button>
              </div>
            </div>

            {live && (
              <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-2xl bg-bg p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Expected cash in drawer</div>
                  <div className="mt-1 text-2xl font-black tabular-nums text-brand" data-testid="expected-cash">
                    {m(live.expectedCash)}
                  </div>
                  <div className="mt-1 text-[11px] text-muted">
                    {m(open.openingFloat)} float + {m(live.cashSales)} cash − {m(live.cashRefunds)} cash refunds − {m(live.dropsTotal + live.payoutsTotal)} out
                  </div>
                </div>
                <div className="rounded-2xl bg-bg p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Sales this shift</div>
                  <div className="mt-1 text-2xl font-black tabular-nums">{m(live.netTotal)}</div>
                  <div className="mt-1 text-[11px] text-muted">
                    {live.saleCount} sale{live.saleCount === 1 ? '' : 's'} · {live.refundCount} reversal{live.refundCount === 1 ? '' : 's'}
                  </div>
                </div>
                <div className="rounded-2xl bg-bg p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Cash movements</div>
                  <div className="mt-1 text-2xl font-black tabular-nums">{m(live.dropsTotal + live.payoutsTotal)}</div>
                  <div className="mt-1 text-[11px] text-muted">
                    drops {m(live.dropsTotal)} · paid out {m(live.payoutsTotal)}
                  </div>
                </div>
                <div className="rounded-2xl bg-bg p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Net by method</div>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {METHODS.map((k) => (
                      <li key={k} className="flex justify-between gap-2">
                        <span className="text-muted">{PAYMENT_LABEL[k]}</span>
                        <span className="font-semibold tabular-nums">{m(live.netByMethod[k])}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {movements.length > 0 && (
              <div className="mt-4">
                <div className="label">Cash movements this shift</div>
                <ul className="flex flex-col gap-1.5">
                  {movements.map((mv) => (
                    <li key={mv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-bg px-3 py-2 text-sm">
                      <span>
                        <span className={`badge mr-2 ${mv.type === 'drop' ? 'bg-accent/15 text-accent' : 'bg-warn/15 text-warn'}`}>{mv.type === 'drop' ? 'Cash drop' : 'Paid out'}</span>
                        {mv.reason} <span className="text-xs text-muted">· {mv.byName} · {formatDateTime(mv.at)}</span>
                      </span>
                      <span className="font-bold tabular-nums">-{m(mv.amount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </>
      )}

      <div className="card overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="font-bold">Shift history</h2>
          <p className="text-xs text-muted">Closed shifts keep their Z-report forever. Open the report any time.</p>
        </div>
        {history.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No closed shifts yet" text="Close the current shift to see its Z-report here." />
          </div>
        ) : (
          <ul className="divide-y divide-line/70">
            {history.map((s) => (
              <li key={s.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid="shift-row">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{formatDateTime(s.openedAt)}</span>
                    <span className={`badge ${s.status === 'open' ? 'bg-good/15 text-good' : 'bg-surface text-muted'}`}>{s.status}</span>
                    {s.zReport && (
                      <span className={`badge ${s.zReport.overShort === 0 ? 'bg-good/15 text-good' : 'bg-warn/15 text-warn'}`}>
                        {s.zReport.overShort === 0 ? 'Balanced' : s.zReport.overShort > 0 ? `Over ${m(s.zReport.overShort)}` : `Short ${m(-s.zReport.overShort)}`}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted">
                    {s.openedByName}
                    {s.closedAt ? ` → closed ${formatDateTime(s.closedAt)} by ${s.closedByName}` : ' → still open'} · float {m(s.openingFloat)}
                    {s.zReport ? ` · net ${m(s.zReport.netTotal)} · expected cash ${m(s.zReport.expectedCash)}` : ''}
                  </div>
                </div>
                {s.zReport && (
                  <button type="button" className="btn btn-sm shrink-0" onClick={() => setZView(s.zReport!)}>
                    View Z-report
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Cash drop / paid out modal */}
      <Modal
        open={moveType !== null}
        onClose={() => {
          if (!busy) setMoveType(null);
        }}
        title={moveType === 'drop' ? 'Cash drop' : 'Paid out'}
        subtitle={moveType === 'drop' ? 'Move cash out of the drawer to the safe.' : 'Record cash taken from the drawer for an expense.'}
        size="sm"
        onSubmit={() => void handleMovement()}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setMoveType(null)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy} data-testid="save-movement">
              {busy ? 'Saving…' : moveType === 'drop' ? 'Record cash drop' : 'Record paid out'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <ErrorBanner message={moveError} />
          <div>
            <label className="label" htmlFor="move-amount">
              Amount ({sym})
            </label>
            <input id="move-amount" data-testid="movement-amount" className="input text-lg font-bold tabular-nums" inputMode="decimal" placeholder="0.00" value={moveAmount} onChange={(e) => setMoveAmount(e.target.value)} autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="move-reason">
              Reason (required)
            </label>
            <input id="move-reason" data-testid="movement-reason" className="input" placeholder={moveType === 'drop' ? 'e.g. Mid-shift banking' : 'e.g. Ice delivery, taxi errand'} value={moveReason} onChange={(e) => setMoveReason(e.target.value)} />
          </div>
          <p className="text-xs text-muted">Cash drops and paid outs reduce the expected cash in the drawer and go to the audit log.</p>
        </div>
      </Modal>

      {/* Close shift modal */}
      <Modal
        open={closeOpen}
        onClose={() => {
          if (!busy && !countedStr) setCloseOpen(false);
        }}
        title="Close shift"
        subtitle={open ? `Opened ${formatDateTime(open.openedAt)} by ${open.openedByName}` : undefined}
        size="md"
        onSubmit={() => void handleClose()}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setCloseOpen(false)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy} data-testid="confirm-close-shift">
              {busy ? 'Closing…' : 'Close shift & print Z-report'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <ErrorBanner message={closeError} />
          <div>
            <span className="label">Cash count mode</span>
            <Segmented
              options={[
                { value: 'guided', label: 'Guided (show expected)' },
                { value: 'blind', label: 'Blind (hide expected)' },
              ]}
              value={countMode}
              onChange={(v) => {
                setCountMode(v);
                setCloseError(null);
              }}
              size="sm"
            />
            <p className="mt-1.5 text-xs text-muted">
              {countMode === 'guided'
                ? 'Count the drawer and compare it with the expected cash below.'
                : 'Count the drawer without seeing the expected amount. The Z-report reveals the over/short after closing.'}
            </p>
          </div>

          {countMode === 'guided' && (
            <div className="flex items-center justify-between rounded-xl bg-bg px-3.5 py-3">
              <span className="text-sm text-muted">Expected cash in drawer</span>
              <span className="text-xl font-black tabular-nums text-brand" data-testid="close-expected">
                {m(closeExpected)}
              </span>
            </div>
          )}

          <div>
            <label className="label" htmlFor="counted-cash">
              Counted cash in drawer ({sym})
            </label>
            <input
              id="counted-cash"
              data-testid="counted-cash"
              className="input text-xl font-bold tabular-nums"
              inputMode="decimal"
              placeholder="0.00"
              value={countedStr}
              onChange={(e) => setCountedStr(e.target.value)}
              autoFocus
            />
          </div>

          {countMode === 'guided' && overShortPreview !== null && (
            <div className={`flex items-center justify-between rounded-xl px-3.5 py-3 ${overShortPreview === 0 ? 'bg-good/10' : overShortPreview > 0 ? 'bg-accent/10' : 'bg-bad/10'}`}>
              <span className="text-sm font-semibold">{overShortPreview === 0 ? 'Balanced to the pesewa' : overShortPreview > 0 ? 'Over by' : 'Short by'}</span>
              <span className={`text-xl font-black tabular-nums ${overShortPreview === 0 ? 'text-good' : overShortPreview > 0 ? 'text-accent' : 'text-bad'}`} data-testid="over-short-preview">
                {m(Math.abs(overShortPreview))}
              </span>
            </div>
          )}
          <p className="text-xs text-muted">After closing, the expected cash, counted cash and over/short are locked into the Z-report and the audit log.</p>
        </div>
      </Modal>

      {/* Z-report modal */}
      <ZReportModal report={zView} settings={settings} onClose={() => setZView(null)} />
    </div>
  );
}

export function ZReportModal({
  report,
  settings,
  onClose,
}: {
  report: ZReport | null;
  settings: { businessName: string; address: string; phone: string; currencySymbol: string };
  onClose: () => void;
}) {
  if (!report) return null;
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);
  const rows: Array<[string, string, string?]> = [
    ['Opening float', m(report.openingFloat)],
    ['Gross sales', m(report.grossTotal), `${report.saleCount} sales`],
    ['Refunds & voids', `-${m(report.refundTotal)}`, `${report.refundCount} reversals`],
    ['Net sales', m(report.netTotal), `VAT included: ${m(report.taxTotal)}`],
    ...METHODS.map((k): [string, string] => [`  ${PAYMENT_LABEL[k]} (gross / refunds / net)`, `${m(report.grossByMethod[k])} / ${m(report.refundsByMethod[k])} / ${m(report.netByMethod[k])}`]),
    ['Cash drops', `-${m(report.dropsTotal)}`],
    ['Paid outs', `-${m(report.payoutsTotal)}`],
    ['Expected cash in drawer', m(report.expectedCash)],
    [`Counted cash (${report.countMode} count)`, m(report.countedCash)],
  ];

  const printZ = () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Z-Report ${report.shiftId}</title><style>
      body{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;color:#111;margin:0;padding:8mm;width:80mm}
      h1{font-size:14px;text-align:center;margin:0 0 2px} .c{text-align:center} .row{display:flex;justify-content:space-between;gap:8px;margin:2px 0}
      .sep{border-top:1px dashed #333;margin:6px 0} .bold{font-weight:700} .big{font-size:14px}
      @page{margin:0}
    </style></head><body>
      <h1>${escapeHtml(settings.businessName)}</h1>
      <div class="c">${escapeHtml(settings.address)}</div>
      <div class="c">${escapeHtml(settings.phone)}</div>
      <div class="sep"></div>
      <div class="c bold big">Z-REPORT</div>
      <div class="row"><span>Shift</span><span>${escapeHtml(report.shiftId)}</span></div>
      <div class="row"><span>Opened</span><span>${escapeHtml(formatDateTime(report.openedAt))} · ${escapeHtml(report.openedByName)}</span></div>
      <div class="row"><span>Closed</span><span>${escapeHtml(formatDateTime(report.closedAt))} · ${escapeHtml(report.closedByName)}</span></div>
      <div class="sep"></div>
      ${rows.map(([l, v]) => `<div class="row"><span>${escapeHtml(l)}</span><span>${escapeHtml(v)}</span></div>`).join('')}
      <div class="sep"></div>
      <div class="row bold big"><span>${report.overShort === 0 ? 'BALANCED' : report.overShort > 0 ? 'OVER' : 'SHORT'}</span><span>${m(Math.abs(report.overShort))}</span></div>
      <div class="sep"></div>
      <div class="c">Point of Sale</div>
      <script>window.onload=function(){window.focus();window.print();}</script>
    </body></html>`;
    const win = window.open('', '_blank', 'width=420,height=700');
    if (!win) return;
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Z-report"
      subtitle={`${formatDateTime(report.closedAt)} · closed by ${report.closedByName}`}
      size="md"
      footer={
        <>
          <button type="button" className="btn" onClick={printZ}>
            <Printer size={17} /> Print Z-report
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="rounded-2xl border border-line bg-bg p-4" data-testid="z-report">
        <div className="mb-3 text-center">
          <div className="text-sm font-extrabold">{settings.businessName}</div>
          <div className="text-xs text-muted">Z-REPORT · {report.shiftId.slice(0, 16)}</div>
        </div>
        <dl className="divide-y divide-line/60 text-sm">
          {rows.map(([label, value, hint]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className={label.startsWith('  ') ? 'whitespace-pre text-xs text-muted' : 'text-muted'}>
                {label.trim()}
                {hint && <span className="ml-1.5 text-[11px] text-muted/80">({hint})</span>}
              </dt>
              <dd className={`shrink-0 text-right tabular-nums ${label === 'Net sales' || label === 'Expected cash in drawer' ? 'font-extrabold' : 'font-semibold'}`}>{value}</dd>
            </div>
          ))}
        </dl>
        <div className={`mt-3 flex items-center justify-between rounded-xl px-3.5 py-3 ${report.overShort === 0 ? 'bg-good/10' : report.overShort > 0 ? 'bg-accent/10' : 'bg-bad/10'}`}>
          <span className="text-sm font-bold">{report.overShort === 0 ? 'BALANCED' : report.overShort > 0 ? 'OVER' : 'SHORT'}</span>
          <span className={`text-2xl font-black tabular-nums ${report.overShort === 0 ? 'text-good' : report.overShort > 0 ? 'text-accent' : 'text-bad'}`} data-testid="z-over-short">
            {m(Math.abs(report.overShort))}
          </span>
        </div>
      </div>
    </Modal>
  );
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

