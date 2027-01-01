import { useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Copy, FileDown, Printer } from 'lucide-react';
import type { Sale, Settings } from '../types';
import { formatMoney } from '../lib/money';
import { formatDateTime } from '../lib/dates';
import { PAYMENT_LABEL, orderReference, receiptSummary } from '../lib/receipt';
import { Modal } from './ui';
import { useApp } from '../state/AppContext';

const RECEIPT_CSS = `
.receipt-paper{background:#fff;color:#111;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;line-height:1.35;padding:10px 12px 14px;margin:0 auto}
.receipt-58{width:58mm;font-size:10px}
.receipt-80{width:80mm;font-size:12px}
.receipt-paper .r-center{text-align:center}
.receipt-paper .r-right{text-align:right}
.receipt-paper .r-bold{font-weight:700}
.receipt-paper .r-sep{border-top:1px dashed #333;margin:6px 0}
.receipt-paper .r-row{display:flex;justify-content:space-between;gap:8px}
.receipt-paper .r-total{font-size:1.25em}
.receipt-paper img.r-logo{max-height:46px;max-width:70%;display:block;margin:0 auto 4px;filter:grayscale(1) contrast(1.2)}
@page{margin:0}
`;

export function ReceiptView({ sale, settings }: { sale: Sale; settings: Settings }) {
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);
  const discountTotal = sale.lineDiscountTotal + sale.cartDiscountAmount;
  const taxPct = (sale.taxRateBp / 100).toFixed(sale.taxRateBp % 100 === 0 ? 0 : 2);
  return (
    <div className={`receipt-paper receipt-${settings.receiptWidth}`} data-testid="receipt">
      <div className="r-center">
        {settings.logoDataUrl && <img className="r-logo" src={settings.logoDataUrl} alt="Business logo" />}
        <div className="r-bold" style={{ fontSize: '1.2em' }}>
          {settings.businessName}
        </div>
        {settings.address && <div>{settings.address}</div>}
        {settings.phone && <div>Tel: {settings.phone}</div>}
      </div>
      <div className="r-sep" />
      <div className="r-row">
        <span>Receipt</span>
        <span className="r-bold">{sale.receiptNo}</span>
      </div>
      <div className="r-row">
        <span>Date</span>
        <span>{formatDateTime(sale.createdAt)}</span>
      </div>
      <div className="r-row">
        <span>Cashier</span>
        <span>{sale.cashierName}</span>
      </div>
      <div className="r-row">
        <span>Order</span>
        <span>{orderReference(sale)}</span>
      </div>
      {sale.orderMode === 'delivery' && (sale.customerPhone || sale.customerAddress) && (
        <div className="r-row">
          <span>Deliver to</span>
          <span className="r-right">
            {sale.customerPhone}
            {sale.customerPhone && sale.customerAddress ? ' · ' : ''}
            {sale.customerAddress}
          </span>
        </div>
      )}
      <div className="r-sep" />
      {sale.items.map((item, idx) => (
        <div key={idx} style={{ marginBottom: 4 }}>
          <div className="r-row">
            <span>
              {item.qty} x {item.name}
            </span>
            <span>{m(item.lineTotal)}</span>
          </div>
          {item.modifiers.length > 0 && (
            <div>
              {item.modifiers.map((mod) => `  + ${mod.name}${mod.priceDelta ? ` (${m(mod.priceDelta)})` : ''}`).join(' ')}
            </div>
          )}
          {item.note && <div>  Note: {item.note}</div>}
          {item.lineDiscount && <div>  Discount: -{m(item.lineTotal >= 0 ? (item.unitPrice + item.modifiers.reduce((a, x) => a + x.priceDelta, 0)) * item.qty - item.lineTotal : 0)}</div>}
        </div>
      ))}
      <div className="r-sep" />
      <div className="r-row">
        <span>Subtotal</span>
        <span>{m(sale.subtotal)}</span>
      </div>
      {discountTotal > 0 && (
        <div className="r-row">
          <span>Discount</span>
          <span>-{m(discountTotal)}</span>
        </div>
      )}
      <div className="r-row">
        <span>VAT ({taxPct}%)</span>
        <span>{m(sale.taxAmount)}</span>
      </div>
      <div className="r-row r-bold r-total">
        <span>TOTAL</span>
        <span>{m(sale.total)}</span>
      </div>
      <div className="r-sep" />
      {sale.payments.map((p, idx) => (
        <div key={idx}>
          <div className="r-row">
            <span>{PAYMENT_LABEL[p.method]}</span>
            <span>{m(p.amount)}</span>
          </div>
          {p.method === 'momo' && (
            <div>
              {'  '}
              {p.momoPhone}
              {p.momoRef ? ` · Ref ${p.momoRef}` : ''} · {p.momoStatus === 'confirmed' ? 'Confirmed' : 'PENDING'}
            </div>
          )}
          {p.method === 'cash' && p.tendered !== undefined && p.tendered > p.amount && (
            <div>
              {'  '}Tendered {m(p.tendered)} · Change {m(p.change ?? 0)}
            </div>
          )}
          {(p.method === 'card' || p.method === 'bank') && p.reference && <div>{'  '}Ref {p.reference}</div>}
        </div>
      ))}
      {sale.changeDue > 0 && (
        <div className="r-row r-bold">
          <span>CHANGE</span>
          <span>{m(sale.changeDue)}</span>
        </div>
      )}
      {sale.status !== 'completed' && (
        <>
          <div className="r-sep" />
          <div className="r-center r-bold">*** {sale.status.toUpperCase()} ***</div>
        </>
      )}
      <div className="r-sep" />
      <div className="r-center">{settings.footer}</div>
      <div className="r-center" style={{ opacity: 0.7, marginTop: 4 }}>
        Powered by Point of Sale
      </div>
    </div>
  );
}

export function ReceiptModal({
  sale,
  open,
  onClose,
  title = 'Receipt',
}: {
  sale: Sale | null;
  open: boolean;
  onClose: () => void;
  title?: string;
}) {
  const { settings, toast } = useApp();
  const summaryRef = useRef<HTMLDivElement | null>(null);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  const handleSavePdf = useCallback(() => {
    const node = summaryRef.current;
    if (!node) return;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${sale?.receiptNo ?? 'Receipt'}</title><style>${RECEIPT_CSS} body{margin:0;background:#fff}</style></head><body>${node.innerHTML}</body></html>`;
    const win = window.open('', '_blank', 'width=420,height=720');
    if (!win) {
      toast("Popup blocked. In the print dialog, choose 'Save as PDF' as the destination.", 'info');
      window.print();
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => {
      try {
        win.print();
      } catch {
        // user can still print manually from the opened window
      }
    }, 250);
  }, [sale, toast]);

  const handleCopy = useCallback(async () => {
    if (!sale) return;
    const text = receiptSummary(sale, settings);
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    toast(copied ? 'WhatsApp receipt summary copied. Paste it in the chat.' : 'Could not copy automatically. Select the receipt text and copy it.', copied ? 'success' : 'error');
  }, [sale, settings, toast]);

  if (!open || !sale) return null;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={title}
        subtitle={`${sale.receiptNo} · ${formatDateTime(sale.createdAt)}`}
        size="md"
        footer={
          <>
            <button type="button" className="btn" onClick={() => void handleCopy()}>
              <Copy size={17} /> Copy WhatsApp
            </button>
            <button type="button" className="btn" onClick={handleSavePdf}>
              <FileDown size={17} /> Save PDF
            </button>
            <button type="button" className="btn btn-primary" onClick={handlePrint}>
              <Printer size={17} /> Print
            </button>
          </>
        }
      >
        <div className="flex justify-center rounded-2xl bg-bg/70 p-4">
          <div ref={summaryRef}>
            <ReceiptView sale={sale} settings={settings} />
          </div>
        </div>
        <p className="mt-3 text-center text-xs text-muted">
          Receipt width: {settings.receiptWidth}mm. Change it in Settings → Receipt.
        </p>
      </Modal>
      {createPortal(
        <div id="print-area" aria-hidden="true">
          <ReceiptView sale={sale} settings={settings} />
        </div>,
        document.body
      )}
    </>
  );
}
