import { Layers, Minus, Pencil, Percent, Plus, Trash2, X } from 'lucide-react';
import type { CartLine, CartTotals, Discount, OrderMode, Settings } from '../types';
import { formatMoney } from '../lib/money';
import { lineTotal } from '../lib/cart';
import { describeDiscount } from '../lib/cart';

export interface CartPanelProps {
  lines: CartLine[];
  cartDiscount: Discount | null;
  totals: CartTotals;
  settings: Settings;
  orderMode: OrderMode;
  setOrderMode: (m: OrderMode) => void;
  tableNo: string;
  setTableNo: (v: string) => void;
  customerName: string;
  setCustomerName: (v: string) => void;
  customerPhone: string;
  setCustomerPhone: (v: string) => void;
  customerAddress: string;
  setCustomerAddress: (v: string) => void;
  heldOrderId: string | null;
  heldLabel: string;
  heldCount: number;
  hasOpenShift: boolean;
  onOpenTabs: () => void;
  onEditLine: (lineId: string) => void;
  onQty: (lineId: string, qty: number) => void;
  onRemove: (lineId: string) => void;
  onDiscount: () => void;
  onHold: () => void;
  onClear: () => void;
  onCheckout: () => void;
  onGoShifts: () => void;
  onCloseMobile?: () => void;
}

const MODES: Array<{ value: OrderMode; label: string }> = [
  { value: 'dine_in', label: 'Dine-in' },
  { value: 'takeaway', label: 'Takeaway' },
  { value: 'delivery', label: 'Delivery' },
];

export function CartPanel(props: CartPanelProps) {
  const { lines, cartDiscount, totals, settings, orderMode, setOrderMode, tableNo, setTableNo, customerName, setCustomerName, customerPhone, setCustomerPhone, customerAddress, setCustomerAddress, heldOrderId, heldLabel, heldCount, hasOpenShift, onOpenTabs, onEditLine, onQty, onRemove, onDiscount, onHold, onClear, onCheckout, onGoShifts, onCloseMobile } = props;
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);
  const discountTotal = totals.lineDiscountTotal + totals.cartDiscountAmount;

  return (
    <div className="card flex h-full max-h-full flex-col overflow-y-auto" data-testid="cart-panel">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-extrabold">Current order</h2>
            {heldOrderId && <span className="badge bg-brand/15 text-brand">Editing tab</span>}
          </div>
          <div className="truncate text-xs text-muted">
            {totals.itemCount} item{totals.itemCount === 1 ? '' : 's'}
            {heldOrderId ? ` · ${heldLabel}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className="btn btn-sm" onClick={onOpenTabs} data-testid="open-tabs">
            <Layers size={15} /> Tabs{heldCount > 0 ? ` (${heldCount})` : ''}
          </button>
          {onCloseMobile && (
            <button type="button" className="btn btn-ghost btn-icon" onClick={onCloseMobile} aria-label="Close cart">
              <X size={20} />
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-2.5 border-b border-line px-4 py-2.5">
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-bg p-1" role="group" aria-label="Order mode">
          {MODES.map((mode) => (
            <button
              key={mode.value}
              type="button"
              data-testid={`mode-${mode.value}`}
              aria-pressed={orderMode === mode.value}
              onClick={() => setOrderMode(mode.value)}
              className={`min-h-[44px] rounded-lg text-sm font-bold transition ${
                orderMode === mode.value ? 'bg-brand text-brand-ink shadow' : 'text-muted hover:text-ink'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
        {orderMode === 'dine_in' && (
          <div>
            <label className="label" htmlFor="table-no">
              Table / tab
            </label>
            <input
              id="table-no"
              data-testid="table-no"
              className="input"
              placeholder="e.g. 4 or VIP 2"
              value={tableNo}
              onChange={(e) => setTableNo(e.target.value)}
            />
          </div>
        )}
        {orderMode === 'delivery' && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="cust-name">
                Customer
              </label>
              <input id="cust-name" className="input" placeholder="Name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="cust-phone">
                Phone
              </label>
              <input id="cust-phone" className="input" inputMode="tel" placeholder="0244…" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
            </div>
            <div className="col-span-2">
              <label className="label" htmlFor="cust-address">
                Delivery address
              </label>
              <input id="cust-address" className="input" placeholder="Area, landmark" value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} />
            </div>
          </div>
        )}
        {!hasOpenShift && (
          <button type="button" onClick={onGoShifts} className="rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-left text-xs text-warn">
            No shift is open. Sales still save, but the Z-report needs an open shift. <span className="font-bold underline">Open a shift</span>
          </button>
        )}
      </div>

      <div className="min-h-[140px] flex-1 overflow-y-auto px-2 py-2" data-testid="cart-lines">
        {lines.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-muted">
            Tap products to add them to the order.
            <div className="mt-1 text-xs">Press <kbd className="rounded border border-line px-1.5 py-0.5 font-mono">/</kbd> to search quickly.</div>
          </div>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {lines.map((line) => (
              <li key={line.lineId} className="rounded-xl bg-bg/60 px-2.5 py-2" data-testid="cart-line">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <button type="button" className="text-left text-sm font-semibold leading-tight hover:text-brand" onClick={() => onEditLine(line.lineId)}>
                      {line.name}
                    </button>
                    {(line.modifiers.length > 0 || line.note || line.discount) && (
                      <div className="mt-0.5 flex flex-wrap gap-1 text-[11px]">
                        {line.modifiers.map((mod, i) => (
                          <span key={`${mod.id}-${i}`} className="rounded-full bg-brand/15 px-1.5 py-0.5 font-medium text-brand">
                            {mod.name}
                            {mod.priceDelta > 0 ? ` +${m(mod.priceDelta)}` : ''}
                          </span>
                        ))}
                        {line.note && <span className="rounded-full bg-surface px-1.5 py-0.5 italic text-muted">“{line.note}”</span>}
                        {line.discount && <span className="rounded-full bg-good/15 px-1.5 py-0.5 font-medium text-good">-{describeDiscount(line.discount)}</span>}
                      </div>
                    )}
                  </div>
                  <div className="text-right text-sm font-bold tabular-nums" data-testid="cart-line-total">
                    {m(lineTotal(line))}
                  </div>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button type="button" className="btn btn-icon h-11 w-11" onClick={() => onQty(line.lineId, line.qty - 1)} aria-label={`Decrease ${line.name}`}>
                      <Minus size={16} />
                    </button>
                    <span className="min-w-[28px] text-center text-sm font-bold tabular-nums" data-testid="cart-line-qty">
                      {line.qty}
                    </span>
                    <button type="button" className="btn btn-icon h-11 w-11" onClick={() => onQty(line.lineId, line.qty + 1)} aria-label={`Increase ${line.name}`}>
                      <Plus size={16} />
                    </button>
                    <span className="ml-1 text-xs text-muted tabular-nums">× {m(line.unitPrice + line.modifiers.reduce((a, x) => a + x.priceDelta, 0))}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" className="btn btn-ghost btn-icon" onClick={() => onEditLine(line.lineId)} aria-label={`Edit ${line.name} modifiers and note`}>
                      <Pencil size={15} />
                    </button>
                    <button type="button" className="btn btn-ghost btn-icon text-bad" onClick={() => onRemove(line.lineId)} aria-label={`Remove ${line.name}`}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="shrink-0 border-t border-line px-4 py-3">
        <div className="flex flex-col gap-1.5 text-sm">
          <div className="flex justify-between">
            <span className="text-muted">Subtotal</span>
            <span className="tabular-nums">{m(totals.subtotal)}</span>
          </div>
          {discountTotal > 0 && (
            <div className="flex justify-between text-good">
              <span>Discount{discountTotal > 0 ? ` (${totals.lineDiscountTotal > 0 ? 'items ' : ''}${cartDiscount ? `bill ${describeDiscount(cartDiscount)}` : ''})` : ''}</span>
              <span className="tabular-nums">-{m(discountTotal)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-muted">VAT ({(settings.taxRateBp / 100).toFixed(settings.taxRateBp % 100 === 0 ? 0 : 2)}%)</span>
            <span className="tabular-nums">{m(totals.taxAmount)}</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between border-t border-dashed border-line pt-2">
            <span className="text-base font-extrabold">TOTAL</span>
            <span className="text-2xl font-black tabular-nums text-brand" data-testid="cart-total">
              {m(totals.total)}
            </span>
          </div>
        </div>

        <div className="mt-3 flex gap-2">
          <button type="button" className="btn flex-1" onClick={onDiscount} data-testid="cart-discount">
            <Percent size={16} /> Discount
          </button>
          <button type="button" className="btn flex-1" onClick={onHold} disabled={lines.length === 0} data-testid="hold-order">
            {heldOrderId ? 'Update tab' : 'Hold / Park'}
          </button>
        </div>
        <div className="mt-2 flex gap-2">
          <button type="button" className="btn btn-primary min-h-[56px] flex-1 text-lg tracking-wide" onClick={onCheckout} disabled={lines.length === 0} data-testid="open-checkout">
            CHARGE {m(totals.total)}
          </button>
          <button type="button" className="btn btn-icon h-[56px] w-[56px]" onClick={onClear} disabled={lines.length === 0} aria-label="Clear cart">
            <Trash2 size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
