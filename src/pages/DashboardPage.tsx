import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, ReceiptText, ShoppingBag, TrendingUp, Wallet } from 'lucide-react';
import type { PaymentMethod, Product, Refund, Sale } from '../types';
import { useApp } from '../state/AppContext';
import { listCategories, listProducts, listRefunds, listSales, listShifts } from '../db/repo';
import { summarizeSales, emptyMethodMap } from '../db/auditCore';
import { inRange, resolveRange, type RangePreset } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { PAYMENT_LABEL } from '../lib/receipt';
import { buildInventoryCsv, buildSalesCsv, buildShiftsCsv, exportFilename } from '../lib/exports';
import { downloadText } from '../lib/csv';
import { StatCard, EmptyState } from '../components/ui';

const PRESETS: Array<{ value: RangePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'custom', label: 'Custom' },
];

const METHOD_COLORS: Record<PaymentMethod, string> = {
  cash: '#f5b83d',
  momo: '#facc15',
  card: '#3ecf8e',
  bank: '#60a5fa',
};

const METHODS: PaymentMethod[] = ['cash', 'momo', 'card', 'bank'];

export function DashboardPage() {
  const { settings, revision, toast } = useApp();
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);

  const [sales, setSales] = useState<Sale[]>([]);
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [preset, setPreset] = useState<RangePreset>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  const load = useCallback(async () => {
    const [s, r, p] = await Promise.all([listSales(), listRefunds(), listProducts()]);
    setSales(s);
    setRefunds(r);
    setProducts(p);
  }, []);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const range = useMemo(() => resolveRange(preset, customFrom || undefined, customTo || undefined), [preset, customFrom, customTo]);

  const rangeSales = useMemo(() => sales.filter((s) => inRange(s.createdAt, range.from, range.to)), [sales, range]);
  const rangeRefunds = useMemo(() => refunds.filter((r) => inRange(r.at, range.from, range.to)), [refunds, range]);
  const summary = useMemo(() => summarizeSales(rangeSales, rangeRefunds), [rangeSales, rangeRefunds]);

  const lowStock = useMemo(
    () =>
      products
        .filter((p) => p.active && p.trackStock && p.stockQty <= p.lowStockThreshold)
        .sort((a, b) => a.stockQty - b.stockQty || a.name.localeCompare(b.name)),
    [products]
  );

  const hourly = useMemo(() => {
    const buckets = new Array<number>(24).fill(0);
    for (const s of rangeSales) buckets[new Date(s.createdAt).getHours()] += s.total;
    for (const r of rangeRefunds) buckets[new Date(r.at).getHours()] -= r.amount;
    return buckets;
  }, [rangeSales, rangeRefunds]);
  const hourlyMax = Math.max(1, ...hourly);

  const mix = useMemo(() => {
    const net = emptyMethodMap();
    for (const s of rangeSales) for (const p of s.payments) net[p.method] += p.amount;
    for (const r of rangeRefunds) for (const p of r.payments) net[p.method] -= p.amount;
    const total = METHODS.reduce((a, k) => a + Math.max(0, net[k]), 0);
    let acc = 0;
    const stops: string[] = [];
    for (const k of METHODS) {
      const value = Math.max(0, net[k]);
      if (total <= 0) break;
      const start = (acc / total) * 100;
      acc += value;
      const end = (acc / total) * 100;
      stops.push(`${METHOD_COLORS[k]} ${start}% ${end}%`);
    }
    return { net, total, gradient: stops.length ? `conic-gradient(${stops.join(', ')})` : 'conic-gradient(rgb(var(--c-line)) 0% 100%)' };
  }, [rangeSales, rangeRefunds]);

  const topItems = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const s of rangeSales) {
      for (const i of s.items) {
        const cur = map.get(i.name) ?? { name: i.name, qty: 0, revenue: 0 };
        cur.qty += i.qty;
        cur.revenue += i.lineTotal;
        map.set(i.name, cur);
      }
    }
    for (const r of rangeRefunds) {
      for (const i of r.items) {
        const cur = map.get(i.name);
        if (!cur) continue;
        cur.qty -= i.qty;
        cur.revenue -= i.lineTotal;
      }
    }
    return Array.from(map.values())
      .filter((x) => x.qty > 0)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);
  }, [rangeSales, rangeRefunds]);
  const topMax = Math.max(1, ...topItems.map((x) => x.revenue));

  const exportSales = () => {
    const csv = buildSalesCsv(rangeSales, rangeRefunds);
    downloadText(exportFilename('sales', range.label, 'csv'), csv, 'text/csv');
    toast(`Sales CSV exported (${rangeSales.length} sales, ${rangeRefunds.length} reversals)`);
  };

  const exportInventory = async () => {
    const cats = await listCategories();
    const freshProducts = await listProducts();
    downloadText(exportFilename('inventory', 'all', 'csv'), buildInventoryCsv(freshProducts, cats), 'text/csv');
    toast(`Inventory CSV exported (${freshProducts.length} products)`);
  };

  const exportShifts = async () => {
    const freshShifts = await listShifts();
    downloadText(exportFilename('shifts', 'all', 'csv'), buildShiftsCsv(freshShifts), 'text/csv');
    toast(`Shifts CSV exported (${freshShifts.length} shifts)`);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted">
            {range.label} · {summary.orderCount} order{summary.orderCount === 1 ? '' : 's'} · {sym} amounts in GHS
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={exportSales} data-testid="export-sales">
            <Download size={16} /> Sales CSV
          </button>
          <button type="button" className="btn" onClick={() => void exportInventory()} data-testid="export-inventory">
            <Download size={16} /> Inventory CSV
          </button>
          <button type="button" className="btn" onClick={() => void exportShifts()} data-testid="export-shifts">
            <Download size={16} /> Shifts CSV
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button key={p.value} type="button" data-testid={`range-${p.value}`} className={`chip min-h-[44px] px-4 text-sm ${preset === p.value ? 'chip-active' : ''}`} onClick={() => setPreset(p.value)}>
            {p.label}
          </button>
        ))}
        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" className="input h-11 w-auto" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} aria-label="From date" />
            <span className="text-muted">to</span>
            <input type="date" className="input h-11 w-auto" value={customTo} onChange={(e) => setCustomTo(e.target.value)} aria-label="To date" />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Net sales" value={m(summary.netSales)} hint={summary.refundTotal > 0 ? `After ${m(summary.refundTotal)} refunds/voids` : 'No refunds in range'} icon={<Wallet size={18} />} tone="good" />
        <StatCard label="Gross profit" value={m(summary.grossProfit)} hint="Net sales ex-VAT minus cost of goods" icon={<TrendingUp size={18} />} />
        <StatCard label="Orders" value={String(summary.orderCount)} hint={`${summary.refundCount} reversal${summary.refundCount === 1 ? '' : 's'}`} icon={<ReceiptText size={18} />} />
        <StatCard label="Avg order value" value={m(summary.aov)} hint={`Discounts given: ${m(summary.discountTotal)}`} icon={<ShoppingBag size={18} />} />
        <StatCard label="Low stock" value={String(lowStock.length)} hint={lowStock.length ? 'Items at or below reorder level' : 'All stock levels healthy'} icon={<AlertTriangle size={18} />} tone={lowStock.length ? 'warn' : 'default'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card p-4 lg:col-span-2">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="font-bold">Hourly net sales</h2>
            <span className="text-xs text-muted">Peak {m(hourlyMax)}</span>
          </div>
          {summary.orderCount === 0 && summary.refundCount === 0 ? (
            <EmptyState title="No sales in this period" text="Pick another date range or ring up a sale." />
          ) : (
            <div className="flex h-48 items-end gap-1" data-testid="hourly-chart">
              {hourly.map((v, h) => (
                <div key={h} className="group relative flex h-full flex-1 flex-col justify-end" title={`${String(h).padStart(2, '0')}:00 — ${m(v)}`}>
                  <div
                    className={`w-full rounded-t-md transition ${v < 0 ? 'bg-bad/70' : 'bg-brand/80 group-hover:bg-brand'}`}
                    style={{ height: `${Math.max(v === 0 ? 0 : 3, (Math.abs(v) / hourlyMax) * 100)}%` }}
                  />
                </div>
              ))}
            </div>
          )}
          <div className="mt-1 flex justify-between text-[10px] text-muted">
            {[0, 3, 6, 9, 12, 15, 18, 21, 23].map((h) => (
              <span key={h}>{String(h).padStart(2, '0')}:00</span>
            ))}
          </div>
        </div>

        <div className="card p-4">
          <h2 className="mb-3 font-bold">Payment mix</h2>
          <div className="flex flex-col items-center gap-4">
            <div className="relative h-32 w-32 shrink-0 rounded-full" style={{ background: mix.gradient }} data-testid="payment-mix">
              <div className="absolute inset-[22%] flex flex-col items-center justify-center rounded-full bg-card text-center">
                <span className="text-[10px] uppercase tracking-wide text-muted">Net</span>
                <span className="text-xs font-extrabold tabular-nums">{m(summary.netSales)}</span>
              </div>
            </div>
            <ul className="flex w-full min-w-0 flex-col gap-2 text-sm">
              {METHODS.map((k) => (
                <li key={k} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: METHOD_COLORS[k] }} />
                    {PAYMENT_LABEL[k]}
                  </span>
                  <span className="font-semibold tabular-nums">{m(mix.net[k])}</span>
                </li>
              ))}
            </ul>
          </div>
          {mix.total > 0 && (
            <p className="mt-3 text-xs text-muted">
              {METHODS.filter((k) => mix.net[k] > 0)
                .map((k) => `${PAYMENT_LABEL[k]} ${Math.round((mix.net[k] / mix.total) * 100)}%`)
                .join(' · ')}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card p-4 lg:col-span-2">
          <h2 className="mb-3 font-bold">Top items</h2>
          {topItems.length === 0 ? (
            <EmptyState title="No items sold in this period" />
          ) : (
            <ul className="flex flex-col gap-3" data-testid="top-items">
              {topItems.map((item, idx) => (
                <li key={item.name}>
                  <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate font-semibold">
                      <span className="mr-1.5 text-muted">{idx + 1}.</span>
                      {item.name}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {item.qty} sold · <span className="font-bold">{m(item.revenue)}</span>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-bg">
                    <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(3, (item.revenue / topMax) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card p-4">
          <h2 className="mb-3 flex items-center gap-2 font-bold">
            <AlertTriangle size={17} className="text-warn" /> Low stock alerts
          </h2>
          {lowStock.length === 0 ? (
            <p className="text-sm text-muted">Every tracked product is above its reorder level.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {lowStock.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 rounded-xl bg-bg px-3 py-2 text-sm">
                  <span className="min-w-0 truncate">
                    {p.emoji} {p.name}
                  </span>
                  <span className={`badge shrink-0 ${p.stockQty <= 0 ? 'bg-bad/15 text-bad' : 'bg-warn/15 text-warn'}`}>
                    {p.stockQty} left · reorder at {p.lowStockThreshold}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 border-t border-line pt-3 text-xs text-muted">
            Tax collected in range: <span className="font-semibold text-ink">{m(summary.taxTotal - rangeRefunds.reduce((a, r) => a + r.taxAmount, 0))}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

