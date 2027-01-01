import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, CreditCard, Landmark, Lock, Smartphone, Trash2 } from 'lucide-react';
import type { CartLine, Discount, OrderMode, Payment, PaymentMethod, Sale, Settings, User } from '../types';
import { formatMoney, parseAmount, quickTenderOptions, toMajorString } from '../lib/money';
import { newId } from '../lib/cart';
import { completeSale } from '../db/repo';
import { chargeWithPaystack, paystackConfigError, paystackTestReference } from '../lib/paystack';
import { PAYMENT_LABEL } from '../lib/receipt';
import { ErrorBanner, Modal, Segmented } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  lines: CartLine[];
  cartDiscount: Discount | null;
  total: number;
  orderMode: OrderMode;
  tableNo: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  heldOrderId: string | null;
  heldLabel: string;
  settings: Settings;
  user: User;
  onComplete: (sale: Sale) => void;
}

const METHODS: Array<{ value: PaymentMethod; label: string; icon: typeof Banknote; hint: string }> = [
  { value: 'cash', label: 'Cash', icon: Banknote, hint: 'Enter what the customer hands over. Change is calculated for you.' },
  { value: 'momo', label: 'MTN MoMo', icon: Smartphone, hint: 'Enter the payer phone, reference ID and whether it is pending or confirmed.' },
  { value: 'card', label: 'Card', icon: CreditCard, hint: 'Record the card terminal reference (optional).' },
  { value: 'bank', label: 'Bank transfer', icon: Landmark, hint: 'Record the transfer reference (optional).' },
];

function parsePhoneOk(raw: string): boolean {
  return /^\+?\d{9,13}$/.test(raw.replace(/[^\d+]/g, ''));
}

export function CheckoutModal(props: Props) {
  const { open, onClose, lines, cartDiscount, total, orderMode, tableNo, customerName, customerPhone, customerAddress, heldOrderId, heldLabel, settings, user, onComplete } = props;
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);

  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [amountStr, setAmountStr] = useState('');
  const [tenderedStr, setTenderedStr] = useState('');
  const [momoPhone, setMomoPhone] = useState('');
  const [momoRef, setMomoRef] = useState('');
  const [momoStatus, setMomoStatus] = useState<'pending' | 'confirmed'>('confirmed');
  const [cardRef, setCardRef] = useState('');
  const [payments, setPayments] = useState<Payment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [charging, setCharging] = useState(false);
  const [clientOrderId, setClientOrderId] = useState(() => newId('ord_'));
  const lockRef = useRef(false);

  // Reset the whole checkout every time it opens.
  useEffect(() => {
    if (!open) return;
    setMethod('cash');
    setAmountStr('');
    setTenderedStr('');
    setMomoPhone('');
    setMomoRef('');
    setMomoStatus('confirmed');
    setCardRef('');
    setPayments([]);
    setError(null);
    setInfo(null);
    setCharging(false);
    setClientOrderId(newId('ord_'));
    lockRef.current = false;
  }, [open]);

  const paid = useMemo(() => payments.reduce((a, p) => a + p.amount, 0), [payments]);
  const remaining = Math.max(0, total - paid);
  const paystackError = paystackConfigError(settings.paystack);

  const currentAmount = useMemo(() => {
    const raw = amountStr.trim() === '' ? remaining : parseAmount(amountStr);
    return raw;
  }, [amountStr, remaining]);

  const tendered = useMemo(() => (tenderedStr.trim() === '' ? null : parseAmount(tenderedStr)), [tenderedStr]);

  const cashPreview = useMemo(() => {
    if (method !== 'cash') return null;
    const handed = tendered ?? remaining;
    if (handed === null || handed <= 0) return null;
    const applied = Math.min(handed, remaining);
    return { handed, applied, change: handed - applied };
  }, [method, tendered, remaining]);

  const buildFormPayment = useCallback((): Payment | { error: string } => {
    if (remaining <= 0) return { error: 'This bill is already fully paid.' };
    if (method === 'cash') {
      const handed = tendered ?? currentAmount;
      if (handed === null || !Number.isFinite(handed) || handed <= 0) return { error: 'Enter a valid cash amount.' };
      const applied = Math.min(handed, remaining);
      return { method: 'cash', amount: applied, tendered: handed, change: handed - applied };
    }
    if (method === 'momo') {
      const amt = currentAmount;
      if (amt === null || !Number.isFinite(amt) || amt <= 0) return { error: 'Enter a valid MoMo amount.' };
      if (amt > remaining) return { error: `MoMo amount is more than the remaining balance of ${m(remaining)}.` };
      const phone = momoPhone.replace(/[^\d+]/g, '');
      if (!parsePhoneOk(phone)) return { error: 'Enter a valid MoMo phone number (for example 0244123456).' };
      const ref = momoRef.trim() || `MOMO-${clientOrderId.slice(-6).toUpperCase()}`;
      return { method: 'momo', amount: amt, momoPhone: phone, momoRef: ref, momoStatus };
    }
    const amt = currentAmount;
    if (amt === null || !Number.isFinite(amt) || amt <= 0) return { error: 'Enter a valid amount.' };
    if (amt > remaining) return { error: `Amount is more than the remaining balance of ${m(remaining)}.` };
    return { method, amount: amt, reference: cardRef.trim() || undefined };
  }, [remaining, method, tendered, currentAmount, momoPhone, momoRef, momoStatus, cardRef, clientOrderId, m]);

  const addPayment = useCallback(() => {
    setError(null);
    setInfo(null);
    if (remaining <= 0) {
      setError('This bill is already fully paid. Press CHARGE to finish.');
      return;
    }
    const built = buildFormPayment();
    if ('error' in built) {
      setError(built.error);
      return;
    }
    setPayments((p) => [...p, built]);
    setAmountStr('');
    setTenderedStr('');
    if (built.method === 'momo' && !momoRef.trim()) setMomoRef(`MOMO-${clientOrderId.slice(-6).toUpperCase()}`);
    setCardRef('');
  }, [remaining, buildFormPayment, momoRef, clientOrderId]);

  const removePayment = useCallback((idx: number) => {
    setPayments((p) => p.filter((_, i) => i !== idx));
    setError(null);
  }, []);

  const charge = useCallback(async () => {
    if (lockRef.current) return;
    setError(null);
    setInfo(null);
    let all = [...payments];
    if (remaining > 0) {
      const built = buildFormPayment();
      if ('error' in built) {
        setError(built.error);
        return;
      }
      all = [...all, built];
    }
    const sum = all.reduce((a, p) => a + p.amount, 0);
    if (sum < total) {
      setError(`Payments are short by ${m(total - sum)}. Add the rest, or use \"Add payment\" to split the bill.`);
      return;
    }
    lockRef.current = true;
    setCharging(true);
    try {
      const sale = await completeSale({
        clientOrderId,
        lines,
        cartDiscount,
        orderMode,
        tableNo,
        customerName,
        customerPhone,
        customerAddress,
        payments: all,
        heldOrderId: heldOrderId ?? undefined,
        actor: { id: user.id, name: user.name, role: user.role },
      });
      onComplete(sale);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete the sale');
      setCharging(false);
      lockRef.current = false;
    }
  }, [payments, remaining, buildFormPayment, total, m, clientOrderId, lines, cartDiscount, orderMode, tableNo, customerName, customerPhone, customerAddress, heldOrderId, user, onComplete]);

  const runPaystack = useCallback(async () => {
    setError(null);
    setInfo(null);
    const amt = currentAmount ?? remaining;
    const ref = (method === 'momo' ? momoRef.trim() : cardRef.trim()) || paystackTestReference();
    const phone = momoPhone.replace(/[^\d+]/g, '');
    setInfo('Contacting Paystack…');
    const result = await chargeWithPaystack(settings.paystack, {
      email: `${phone || 'customer'}@pos.local`,
      phone,
      amount: amt,
      reference: ref,
    });
    if (method === 'momo') setMomoRef(result.reference);
    else setCardRef(result.reference);
    if (result.status === 'confirmed') {
      setMomoStatus('confirmed');
      setInfo(result.message);
    } else if (result.status === 'pending') {
      if (method === 'momo') setMomoStatus('pending');
      setInfo(result.message);
    } else {
      setError(result.message);
    }
  }, [currentAmount, remaining, method, momoRef, cardRef, momoPhone, settings.paystack]);

  const activeMeta = METHODS.find((x) => x.value === method)!;
  const ActiveIcon = activeMeta.icon;
  const tenderOptions = useMemo(() => quickTenderOptions(remaining), [remaining]);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!charging) onClose();
      }}
      title="Checkout"
      subtitle={`${orderMode === 'dine_in' && tableNo ? `Table ${tableNo} · ` : ''}${heldLabel || orderMode.replace('_', '-')}`}
      size="lg"
      onSubmit={() => void charge()}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={charging}>
            Cancel
          </button>
          {remaining > 0 && (
            <button type="button" className="btn" onClick={addPayment} disabled={charging} data-testid="add-payment">
              Add payment (split)
            </button>
          )}
          <button
            type="submit"
            className="btn btn-primary min-h-[52px] min-w-[190px] px-6 text-base"
            disabled={charging}
            data-testid="charge-button"
          >
            {charging ? (
              <>
                <Lock size={18} /> Processing…
              </>
            ) : remaining > 0 ? (
              `CHARGE ${m(remaining)}`
            ) : (
              'CHARGE — COMPLETE SALE'
            )}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-line bg-card p-3 text-center">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Total</div>
            <div className="text-lg font-extrabold tabular-nums">{m(total)}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Paid</div>
            <div className="text-lg font-extrabold tabular-nums text-good">{m(paid)}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Remaining</div>
            <div className="text-lg font-extrabold tabular-nums text-brand" data-testid="checkout-remaining">
              {m(remaining)}
            </div>
          </div>
        </div>

        {payments.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="label mb-0">Payments on this bill</div>
            {payments.map((p, idx) => (
              <div key={idx} className="flex items-center justify-between gap-2 rounded-xl border border-good/40 bg-good/5 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold">{PAYMENT_LABEL[p.method]}</span>{' '}
                  <span className="text-muted">
                    {p.method === 'momo' ? `${p.momoPhone} · ${p.momoRef} · ${p.momoStatus}` : p.method === 'cash' ? `tendered ${m(p.tendered ?? p.amount)}` : p.reference ?? ''}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-bold tabular-nums">{m(p.amount)}</span>
                  <button type="button" className="btn btn-ghost btn-icon" onClick={() => removePayment(idx)} aria-label={`Remove ${PAYMENT_LABEL[p.method]} payment`} disabled={charging}>
                    <Trash2 size={16} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}

        {remaining > 0 && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {METHODS.map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`method-${opt.value}`}
                    onClick={() => {
                      setMethod(opt.value);
                      setError(null);
                      setInfo(null);
                      setAmountStr('');
                      setTenderedStr('');
                    }}
                    className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl border px-2 text-sm font-bold transition ${
                      method === opt.value ? 'border-brand bg-brand/15 text-brand' : 'border-line bg-surface text-muted hover:text-ink'
                    }`}
                  >
                    <Icon size={18} /> {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="rounded-2xl border border-line bg-card p-4">
              <div className="mb-3 flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/15 text-brand">
                  <ActiveIcon size={20} />
                </span>
                <div>
                  <div className="font-bold">{activeMeta.label}</div>
                  <div className="text-xs text-muted">{activeMeta.hint}</div>
                </div>
              </div>

              {method === 'cash' && (
                <div className="flex flex-col gap-3">
                  <div>
                    <label className="label" htmlFor="cash-tendered">
                      Cash received ({sym})
                    </label>
                    <input
                      id="cash-tendered"
                      data-testid="cash-tendered"
                      className="input text-xl font-bold tabular-nums"
                      inputMode="decimal"
                      placeholder={toMajorString(remaining)}
                      value={tenderedStr}
                      onChange={(e) => setTenderedStr(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {tenderOptions.map((opt, i) => (
                      <button
                        key={opt}
                        type="button"
                        className={`chip ${i === 0 ? 'chip-active' : ''}`}
                        onClick={() => setTenderedStr(toMajorString(opt))}
                      >
                        {i === 0 ? 'Exact ' : ''}
                        {m(opt)}
                      </button>
                    ))}
                  </div>
                  {cashPreview && (
                    <div className="flex items-center justify-between rounded-xl bg-bg px-3 py-2.5">
                      <span className="text-sm text-muted">Change to give</span>
                      <span className="text-xl font-extrabold tabular-nums text-good" data-testid="cash-change">
                        {m(cashPreview.change)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {method === 'momo' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="momo-phone">
                      Payer phone (MTN MoMo)
                    </label>
                    <input
                      id="momo-phone"
                      data-testid="momo-phone"
                      className="input tabular-nums"
                      inputMode="tel"
                      placeholder="0244 123 456"
                      value={momoPhone}
                      onChange={(e) => setMomoPhone(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="momo-amount">
                      Amount ({sym}) — empty = full remaining
                    </label>
                    <input
                      id="momo-amount"
                      data-testid="momo-amount"
                      className="input tabular-nums"
                      inputMode="decimal"
                      placeholder={toMajorString(remaining)}
                      value={amountStr}
                      onChange={(e) => setAmountStr(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="momo-ref">
                      Reference ID
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="momo-ref"
                        data-testid="momo-ref"
                        className="input"
                        placeholder="Auto-generated if empty"
                        value={momoRef}
                        onChange={(e) => setMomoRef(e.target.value)}
                      />
                      <button type="button" className="btn shrink-0" onClick={() => setMomoRef(paystackTestReference())}>
                        New ref
                      </button>
                    </div>
                  </div>
                  <div>
                    <span className="label">MoMo status</span>
                    <Segmented
                      options={[
                        { value: 'confirmed', label: 'Confirmed' },
                        { value: 'pending', label: 'Pending' },
                      ]}
                      value={momoStatus}
                      onChange={setMomoStatus}
                      size="sm"
                    />
                  </div>
                </div>
              )}

              {(method === 'card' || method === 'bank') && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="card-amount">
                      Amount ({sym}) — empty = full remaining
                    </label>
                    <input
                      id="card-amount"
                      data-testid="card-amount"
                      className="input tabular-nums"
                      inputMode="decimal"
                      placeholder={toMajorString(remaining)}
                      value={amountStr}
                      onChange={(e) => setAmountStr(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="card-ref">
                      {method === 'card' ? 'Terminal / card reference' : 'Transfer reference'} (optional)
                    </label>
                    <input
                      id="card-ref"
                      data-testid="card-ref"
                      className="input"
                      placeholder={method === 'card' ? 'POS-1042' : 'TRF-8871'}
                      value={cardRef}
                      onChange={(e) => setCardRef(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {(method === 'momo' || method === 'card') && (
                <div className="mt-4 flex flex-col gap-2 rounded-xl border border-line bg-surface p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-muted">
                      Paystack: <span className="font-semibold uppercase text-ink">{settings.paystack.mode}</span>
                      {settings.paystack.mode !== 'manual' && settings.paystack.publicKey ? ` · ${settings.paystack.publicKey.slice(0, 12)}…` : ''}
                    </div>
                    <button type="button" className="btn btn-sm" onClick={() => void runPaystack()}>
                      Charge with Paystack
                    </button>
                  </div>
                  {paystackError && settings.paystack.mode !== 'manual' && <div className="text-xs text-warn">{paystackError} You can still record the payment manually.</div>}
                </div>
              )}
            </div>
          </>
        )}

        <ErrorBanner message={error} />
        {info && (
          <div className="rounded-xl border border-line bg-card px-3.5 py-2.5 text-sm text-ink" role="status">
            {info}
          </div>
        )}
        <p className="text-center text-xs text-muted">
          Double charges are blocked: this checkout has an idempotency key, so a repeated tap returns the same receipt.
        </p>
      </div>
    </Modal>
  );
}
