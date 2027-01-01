import { useCallback, useEffect, useMemo, useState } from 'react';
import { Boxes, History, Pencil, Plus, Search, Tags, Trash2, Wrench } from 'lucide-react';
import type { Category, Modifier, Product, StockAdjustment } from '../types';
import { useApp } from '../state/AppContext';
import {
  adjustStock,
  createProduct,
  deleteCategory,
  deleteModifier,
  deleteProduct,
  listCategories,
  listModifiers,
  listProducts,
  listStockAdjustments,
  putCategory,
  putModifier,
  updateProduct,
  type Actor,
} from '../db/repo';
import { formatMoney, parseAmount, toMajorString } from '../lib/money';
import { formatDateTime } from '../lib/dates';
import { ConfirmDialog, EmptyState, ErrorBanner, Modal, Segmented } from '../components/ui';

type Tab = 'products' | 'stocklog';

export function InventoryPage() {
  const { settings, user, revision, refresh, toast } = useApp();
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);
  const actor: Actor | null = user ? { id: user.id, name: user.name, role: user.role } : null;

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [modifiers, setModifiers] = useState<Modifier[]>([]);
  const [adjustments, setAdjustments] = useState<StockAdjustment[]>([]);
  const [tab, setTab] = useState<Tab>('products');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [form, setForm] = useState<{ open: boolean; product: Product | null }>({ open: false, product: null });
  const [adjustFor, setAdjustFor] = useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [modsOpen, setModsOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, c, mo, adj] = await Promise.all([listProducts(), listCategories(), listModifiers(), listStockAdjustments(250)]);
    setProducts(p);
    setCategories(c);
    setModifiers(mo);
    setAdjustments(adj);
  }, []);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => catFilter === 'all' || p.categoryId === catFilter)
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q));
  }, [products, search, catFilter]);

  const lowCount = products.filter((p) => p.active && p.trackStock && p.stockQty <= p.lowStockThreshold).length;

  const confirmDelete = async () => {
    if (!deleteTarget || !actor) return;
    setBusy(true);
    try {
      await deleteProduct(deleteTarget.id, actor);
      toast(`Deleted "${deleteTarget.name}"`, 'info');
      setDeleteTarget(null);
      await load();
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Inventory</h1>
          <p className="text-sm text-muted">
            {products.length} products · {categories.length} categories · {modifiers.length} modifiers
            {lowCount > 0 ? ` · ${lowCount} low on stock` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => setCatsOpen(true)} data-testid="manage-categories">
            <Tags size={16} /> Categories
          </button>
          <button type="button" className="btn" onClick={() => setModsOpen(true)} data-testid="manage-modifiers">
            <Wrench size={16} /> Modifiers
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setForm({ open: true, product: null })} data-testid="add-product">
            <Plus size={17} /> Add product
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          options={[
            { value: 'products', label: 'Products' },
            { value: 'stocklog', label: 'Stock log' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'products' && (
          <div className="relative w-full sm:w-72">
            <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input pl-9" placeholder="Search name, SKU, barcode…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search inventory" />
          </div>
        )}
      </div>

      {tab === 'products' && (
        <>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            <button type="button" className={`chip min-h-[44px] shrink-0 px-4 text-sm ${catFilter === 'all' ? 'chip-active' : ''}`} onClick={() => setCatFilter('all')}>
              All
            </button>
            {categories.map((c) => (
              <button key={c.id} type="button" className={`chip min-h-[44px] shrink-0 px-4 text-sm ${catFilter === c.id ? 'chip-active' : ''}`} onClick={() => setCatFilter(c.id)}>
                <span className="h-2 w-2 rounded-full" style={{ background: c.color }} />
                {c.name}
              </button>
            ))}
          </div>

          {visible.length === 0 ? (
            <EmptyState icon={<Boxes size={26} />} title="No products found" text="Add a product or change the filters." />
          ) : (
            <>
              <div className="card hidden overflow-x-auto lg:block">
                <table className="w-full border-collapse">
                  <thead className="border-b border-line bg-card/60">
                    <tr>
                      <th className="table-th">Product</th>
                      <th className="table-th">Category</th>
                      <th className="table-th">SKU / barcode</th>
                      <th className="table-th text-right">Price</th>
                      <th className="table-th text-right">Cost</th>
                      <th className="table-th text-right">Stock</th>
                      <th className="table-th text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((p) => {
                      const low = p.trackStock && p.stockQty <= p.lowStockThreshold;
                      return (
                        <tr key={p.id} className="border-b border-line/60 last:border-0 hover:bg-card/50" data-testid={`inventory-row-${p.sku}`}>
                          <td className="table-td">
                            <div className="flex items-center gap-2">
                              <span className="text-xl">{p.emoji}</span>
                              <div>
                                <div className="font-semibold">
                                  {p.name} {!p.active && <span className="badge ml-1 bg-surface text-muted">Hidden</span>}
                                </div>
                                {p.modifierIds.length > 0 && <div className="text-[11px] text-muted">{p.modifierIds.length} modifier(s)</div>}
                              </div>
                            </div>
                          </td>
                          <td className="table-td text-muted">{catById.get(p.categoryId)?.name ?? '—'}</td>
                          <td className="table-td font-mono text-xs text-muted">
                            {p.sku}
                            <div>{p.barcode}</div>
                          </td>
                          <td className="table-td text-right font-bold tabular-nums">{m(p.price)}</td>
                          <td className="table-td text-right tabular-nums text-muted">{m(p.costPrice)}</td>
                          <td className="table-td text-right">
                            {p.trackStock ? (
                              <span className={`badge ${p.stockQty <= 0 ? 'bg-bad/15 text-bad' : low ? 'bg-warn/15 text-warn' : 'bg-surface text-muted'}`}>
                                {p.stockQty} · reorder {p.lowStockThreshold}
                              </span>
                            ) : (
                              <span className="badge bg-surface text-muted">Made to order</span>
                            )}
                          </td>
                          <td className="table-td">
                            <div className="flex justify-end gap-1">
                              <button type="button" className="btn btn-sm" onClick={() => setAdjustFor(p)}>
                                <Boxes size={14} /> Stock
                              </button>
                              <button type="button" className="btn btn-sm" onClick={() => setForm({ open: true, product: p })} aria-label={`Edit ${p.name}`}>
                                <Pencil size={14} />
                              </button>
                              <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(p)} aria-label={`Delete ${p.name}`}>
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <ul className="flex flex-col gap-2.5 lg:hidden">
                {visible.map((p) => {
                  const low = p.trackStock && p.stockQty <= p.lowStockThreshold;
                  return (
                    <li key={p.id} className="card p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold">
                            {p.emoji} {p.name}
                          </div>
                          <div className="text-xs text-muted">
                            {catById.get(p.categoryId)?.name} · {p.sku} · cost {m(p.costPrice)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-extrabold tabular-nums text-brand">{m(p.price)}</div>
                          {p.trackStock ? (
                            <span className={`badge ${p.stockQty <= 0 ? 'bg-bad/15 text-bad' : low ? 'bg-warn/15 text-warn' : 'bg-surface text-muted'}`}>{p.stockQty} in stock</span>
                          ) : (
                            <span className="badge bg-surface text-muted">Made to order</span>
                          )}
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" className="btn btn-sm" onClick={() => setAdjustFor(p)}>
                          <Boxes size={14} /> Stock
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => setForm({ open: true, product: p })}>
                          <Pencil size={14} /> Edit
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(p)}>
                          <Trash2 size={14} /> Delete
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}

      {tab === 'stocklog' && (
        <div className="card overflow-hidden">
          {adjustments.length === 0 ? (
            <EmptyState icon={<History size={26} />} title="No stock movements yet" text="Sales, refunds, restocks, spoilage and counts appear here with reasons." />
          ) : (
            <ul className="divide-y divide-line/70">
              {adjustments.map((a) => (
                <li key={a.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                  <div className="w-36 shrink-0 text-xs tabular-nums text-muted">{formatDateTime(a.at)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{a.productName}</span>
                      <span
                        className={`badge ${
                          a.type === 'sale' ? 'bg-good/15 text-good' : a.type === 'refund' ? 'bg-brand/15 text-brand' : a.type === 'spoilage' ? 'bg-bad/15 text-bad' : 'bg-accent/15 text-accent'
                        }`}
                      >
                        {a.type}
                      </span>
                      <span className={`font-bold tabular-nums ${a.qtyChange >= 0 ? 'text-good' : 'text-bad'}`}>
                        {a.qtyChange >= 0 ? '+' : ''}
                        {a.qtyChange}
                      </span>
                      <span className="text-xs text-muted tabular-nums">
                        {a.previousQty} → {a.newQty}
                      </span>
                    </div>
                    <div className="text-xs text-muted">
                      {a.reason} · {a.byName}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {form.open && actor && (
        <ProductFormModal
          product={form.product}
          categories={categories}
          modifiers={modifiers}
          symbol={sym}
          onClose={() => setForm({ open: false, product: null })}
          onSaved={async (msg) => {
            toast(msg);
            setForm({ open: false, product: null });
            await load();
            refresh();
          }}
          actor={actor}
        />
      )}

      {adjustFor && actor && (
        <StockAdjustModal
          product={adjustFor}
          symbol={sym}
          actor={actor}
          onClose={() => setAdjustFor(null)}
          onDone={async (msg) => {
            toast(msg);
            setAdjustFor(null);
            await load();
            refresh();
          }}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`Delete "${deleteTarget?.name}"?`}
        message="Past sales keep their item names and totals. The product is removed from the register and inventory."
        confirmLabel="Delete product"
        danger
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />

      {catsOpen && actor && (
        <CategoriesModal
          categories={categories}
          actor={actor}
          onClose={() => setCatsOpen(false)}
          onChanged={async (msg) => {
            if (msg) toast(msg);
            await load();
            refresh();
          }}
        />
      )}

      {modsOpen && actor && (
        <ModifiersModal
          modifiers={modifiers}
          symbol={sym}
          actor={actor}
          onClose={() => setModsOpen(false)}
          onChanged={async (msg) => {
            if (msg) toast(msg);
            await load();
            refresh();
          }}
        />
      )}
    </div>
  );
}

function ProductFormModal({
  product,
  categories,
  modifiers,
  symbol,
  actor,
  onClose,
  onSaved,
}: {
  product: Product | null;
  categories: Category[];
  modifiers: Modifier[];
  symbol: string;
  actor: Actor;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void>;
}) {
  const [name, setName] = useState(product?.name ?? '');
  const [emoji, setEmoji] = useState(product?.emoji ?? '🍽️');
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? categories[0]?.id ?? '');
  const [price, setPrice] = useState(product ? toMajorString(product.price) : '');
  const [costPrice, setCostPrice] = useState(product ? toMajorString(product.costPrice) : '');
  const [sku, setSku] = useState(product?.sku ?? '');
  const [barcode, setBarcode] = useState(product?.barcode ?? '');
  const [trackStock, setTrackStock] = useState(product?.trackStock ?? true);
  const [stockQty, setStockQty] = useState(String(product?.stockQty ?? 0));
  const [threshold, setThreshold] = useState(String(product?.lowStockThreshold ?? 10));
  const [modifierIds, setModifierIds] = useState<string[]>(product?.modifierIds ?? []);
  const [active, setActive] = useState(product?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError(null);
    const priceP = parseAmount(price);
    const costP = parseAmount(costPrice);
    if (priceP === null) return setError('Enter a valid price, e.g. 65 or 65.00');
    if (costP === null) return setError('Enter a valid cost price, e.g. 28 or 28.00');
    if (!sku.trim()) return setError('SKU is required (used for search and exports)');
    const qty = Number(stockQty);
    const low = Number(threshold);
    if (!Number.isInteger(qty)) return setError('Stock must be a whole number');
    if (!Number.isInteger(low) || low < 0) return setError('Low stock level must be a whole number, zero or more');
    const payload = {
      name: name.trim(),
      emoji: emoji.trim() || '🍽️',
      categoryId,
      price: priceP,
      costPrice: costP,
      sku: sku.trim(),
      barcode: barcode.trim(),
      trackStock,
      stockQty: trackStock ? qty : 0,
      lowStockThreshold: low,
      modifierIds,
      active,
    };
    setBusy(true);
    try {
      if (product) {
        await updateProduct(product.id, payload, actor);
        await onSaved(`Saved "${payload.name}"`);
      } else {
        await createProduct(payload, actor);
        await onSaved(`Added "${payload.name}"`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save product');
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title={product ? `Edit ${product.name}` : 'Add product'}
      subtitle={product ? 'Price or cost changes are written to the audit log.' : 'New products appear on the register straight away.'}
      size="lg"
      onSubmit={() => void save()}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy} data-testid="save-product">
            {busy ? 'Saving…' : product ? 'Save changes' : 'Add product'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <ErrorBanner message={error} />}
        <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
          <div>
            <label className="label" htmlFor="prod-name">
              Product name
            </label>
            <input id="prod-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sobolo (500ml)" autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="prod-emoji">
              Icon
            </label>
            <input id="prod-emoji" className="input text-center text-xl" value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={4} />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="prod-cat">
              Category
            </label>
            <select id="prod-cat" className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="prod-price">
              Selling price ({symbol})
            </label>
            <input id="prod-price" className="input tabular-nums" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="65.00" />
          </div>
          <div>
            <label className="label" htmlFor="prod-cost">
              Cost price ({symbol})
            </label>
            <input id="prod-cost" className="input tabular-nums" inputMode="decimal" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} placeholder="28.00" />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="prod-sku">
              SKU
            </label>
            <input id="prod-sku" className="input" value={sku} onChange={(e) => setSku(e.target.value)} placeholder="DRK-099" />
          </div>
          <div>
            <label className="label" htmlFor="prod-barcode">
              Barcode
            </label>
            <input id="prod-barcode" className="input" value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="Scan or type barcode" />
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-card p-3.5">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
            <input type="checkbox" className="h-5 w-5 accent-brand" checked={trackStock} onChange={(e) => setTrackStock(e.target.checked)} />
            <span>
              <span className="block text-sm font-semibold">Track stock for this product</span>
              <span className="block text-xs text-muted">Stock is deducted on sale and restored on refund/void. Turn off for made-to-order items.</span>
            </span>
          </label>
          {trackStock && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="prod-stock">
                  Stock quantity
                </label>
                <input id="prod-stock" className="input tabular-nums" type="number" step={1} value={stockQty} onChange={(e) => setStockQty(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="prod-threshold">
                  Low stock alert level
                </label>
                <input id="prod-threshold" className="input tabular-nums" type="number" step={1} min={0} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              </div>
            </div>
          )}
        </div>

        <div>
          <span className="label">Available modifiers</span>
          {modifiers.length === 0 ? (
            <div className="text-sm text-muted">No modifiers yet. Create them with the Modifiers button.</div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {modifiers.map((mod) => {
                const on = modifierIds.includes(mod.id);
                return (
                  <button
                    key={mod.id}
                    type="button"
                    aria-pressed={on}
                    className={`chip min-h-[44px] px-4 text-sm ${on ? 'chip-active' : ''}`}
                    onClick={() => setModifierIds((ids) => (on ? ids.filter((x) => x !== mod.id) : [...ids, mod.id]))}
                  >
                    {mod.name}
                    {mod.priceDelta > 0 ? ` +${formatMoney(mod.priceDelta, symbol)}` : ''}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
          <input type="checkbox" className="h-5 w-5 accent-brand" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span className="text-sm font-semibold">Show on the register</span>
        </label>
      </div>
    </Modal>
  );
}

function StockAdjustModal({
  product,
  symbol,
  actor,
  onClose,
  onDone,
}: {
  product: Product;
  symbol: string;
  actor: Actor;
  onClose: () => void;
  onDone: (msg: string) => Promise<void>;
}) {
  const [type, setType] = useState<'restock' | 'spoilage' | 'count'>('restock');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError(null);
    const n = Number(qty);
    if (qty.trim() === '' || !Number.isInteger(n) || n < 0) return setError('Enter a whole number, zero or more');
    if (!reason.trim()) return setError('A reason is required for every stock adjustment');
    setBusy(true);
    try {
      const updated = await adjustStock(product.id, { type, qty: n, reason: reason.trim() }, actor);
      await onDone(`${product.name}: stock is now ${updated.stockQty}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed');
      setBusy(false);
    }
  };

  const preview =
    qty.trim() === '' || !Number.isInteger(Number(qty))
      ? null
      : type === 'restock'
        ? product.stockQty + Number(qty)
        : type === 'spoilage'
          ? product.stockQty - Number(qty)
          : Number(qty);

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title={`Stock adjustment — ${product.name}`}
      subtitle={`Current stock: ${product.trackStock ? product.stockQty : 'not tracked'} · price ${formatMoney(product.price, symbol)}`}
      size="sm"
      onSubmit={() => void save()}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save adjustment'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <ErrorBanner message={error} />}
        <Segmented
          options={[
            { value: 'restock', label: 'Restock' },
            { value: 'spoilage', label: 'Spoilage' },
            { value: 'count', label: 'Manual count' },
          ]}
          value={type}
          onChange={(v) => {
            setType(v);
            setQty(v === 'count' ? String(product.stockQty) : '');
          }}
          size="sm"
        />
        <div>
          <label className="label" htmlFor="adj-qty">
            {type === 'count' ? 'Counted quantity (actual on hand)' : type === 'restock' ? 'Quantity added' : 'Quantity spoiled / lost'}
          </label>
          <input id="adj-qty" className="input text-lg font-bold tabular-nums" type="number" min={0} step={1} value={qty} onChange={(e) => setQty(e.target.value)} autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="adj-reason">
            Reason (required)
          </label>
          <input id="adj-reason" className="input" placeholder={type === 'restock' ? 'e.g. Supplier delivery #204' : type === 'spoilage' ? 'e.g. Broken bottle, expired' : 'e.g. Month-end count'} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        {preview !== null && (
          <div className="flex items-center justify-between rounded-xl bg-bg px-3.5 py-2.5 text-sm">
            <span className="text-muted">New stock level</span>
            <span className={`font-bold tabular-nums ${preview < 0 ? 'text-bad' : 'text-ink'}`}>
              {product.stockQty} → {preview}
            </span>
          </div>
        )}
      </div>
    </Modal>
  );
}

function CategoriesModal({
  categories,
  actor,
  onClose,
  onChanged,
}: {
  categories: Category[];
  actor: Actor;
  onClose: () => void;
  onChanged: (msg?: string) => Promise<void>;
}) {
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(categories.map((c) => [c.id, c.name])));
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState('#f5b83d');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await onChanged(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Categories" subtitle="Rename, add or remove register tabs." size="md" footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <div className="flex flex-col gap-3">
        {error && <ErrorBanner message={error} />}
        <ul className="flex flex-col gap-2">
          {categories.map((c) => (
            <li key={c.id} className="flex items-center gap-2">
              <span className="h-9 w-2 shrink-0 rounded-full" style={{ background: c.color }} />
              <input className="input" value={names[c.id] ?? ''} onChange={(e) => setNames((n) => ({ ...n, [c.id]: e.target.value }))} aria-label={`Category name ${c.name}`} />
              <button
                type="button"
                className="btn btn-sm shrink-0"
                disabled={busy || (names[c.id] ?? '').trim() === '' || names[c.id] === c.name}
                onClick={() => void run(() => putCategory({ id: c.id, name: names[c.id], color: c.color, sort: c.sort }, actor), `Renamed to "${names[c.id].trim()}"`)}
              >
                Save
              </button>
              <button type="button" className="btn btn-danger btn-icon shrink-0" disabled={busy} onClick={() => void run(() => deleteCategory(c.id, actor), `Deleted "${c.name}"`)} aria-label={`Delete category ${c.name}`}>
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-2 rounded-2xl border border-line bg-card p-3">
          <div className="label">Add category</div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="color" className="h-11 w-12 cursor-pointer rounded-lg border border-line bg-surface" value={newColor} onChange={(e) => setNewColor(e.target.value)} aria-label="Category colour" />
            <input className="input flex-1" placeholder="e.g. Bitters & Mixers" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New category name" />
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || newName.trim() === ''}
              onClick={() =>
                void run(async () => {
                  await putCategory({ name: newName, color: newColor }, actor);
                  setNewName('');
                }, `Added "${newName.trim()}"`)
              }
            >
              <Plus size={16} /> Add
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ModifiersModal({
  modifiers,
  symbol,
  actor,
  onClose,
  onChanged,
}: {
  modifiers: Modifier[];
  symbol: string;
  actor: Actor;
  onClose: () => void;
  onChanged: (msg?: string) => Promise<void>;
}) {
  const [edits, setEdits] = useState<Record<string, { name: string; group: string; price: string }>>(() =>
    Object.fromEntries(modifiers.map((m) => [m.id, { name: m.name, group: m.group, price: toMajorString(m.priceDelta) }]))
  );
  const [newMod, setNewMod] = useState({ name: '', group: 'Extras', price: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await onChanged(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const saveExisting = (m: Modifier) => {
    const e = edits[m.id];
    const price = e.price.trim() === '' ? 0 : parseAmount(e.price);
    if (price === null) {
      setError('Enter a valid modifier price');
      return;
    }
    void run(() => putModifier({ id: m.id, name: e.name, group: e.group, priceDelta: price }, actor), `Saved modifier "${e.name}"`);
  };

  const addNew = () => {
    const price = newMod.price.trim() === '' ? 0 : parseAmount(newMod.price);
    if (price === null) {
      setError('Enter a valid modifier price');
      return;
    }
    void run(async () => {
      await putModifier({ name: newMod.name, group: newMod.group, priceDelta: price }, actor);
      setNewMod({ name: '', group: 'Extras', price: '' });
    }, `Added modifier "${newMod.name}"`);
  };

  return (
    <Modal open onClose={onClose} title="Modifiers" subtitle="Extras like “extra spicy”, “no ice” or “double shot”." size="lg" footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <div className="flex flex-col gap-3">
        {error && <ErrorBanner message={error} />}
        <ul className="flex flex-col gap-2">
          {modifiers.map((m) => {
            const e = edits[m.id] ?? { name: m.name, group: m.group, price: toMajorString(m.priceDelta) };
            return (
              <li key={m.id} className="grid gap-2 rounded-xl border border-line bg-card p-2.5 sm:grid-cols-[1.3fr_0.9fr_0.7fr_auto]">
                <input className="input" value={e.name} onChange={(ev) => setEdits((x) => ({ ...x, [m.id]: { ...e, name: ev.target.value } }))} aria-label={`Modifier name ${m.name}`} />
                <input className="input" value={e.group} onChange={(ev) => setEdits((x) => ({ ...x, [m.id]: { ...e, group: ev.target.value } }))} aria-label={`Modifier group ${m.name}`} placeholder="Group" />
                <input className="input tabular-nums" inputMode="decimal" value={e.price} onChange={(ev) => setEdits((x) => ({ ...x, [m.id]: { ...e, price: ev.target.value } }))} aria-label={`Modifier price ${m.name}`} placeholder={`0.00 ${symbol}`} />
                <div className="flex gap-1">
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => saveExisting(m)}>
                    Save
                  </button>
                  <button type="button" className="btn btn-danger btn-icon" disabled={busy} onClick={() => void run(() => deleteModifier(m.id, actor), `Deleted modifier "${m.name}"`)} aria-label={`Delete modifier ${m.name}`}>
                    <Trash2 size={15} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        <div className="rounded-2xl border border-line bg-card p-3">
          <div className="label">Add modifier</div>
          <div className="grid gap-2 sm:grid-cols-[1.3fr_0.9fr_0.7fr_auto]">
            <input className="input" placeholder="Name, e.g. Extra ginger" value={newMod.name} onChange={(e) => setNewMod((x) => ({ ...x, name: e.target.value }))} aria-label="New modifier name" />
            <input className="input" placeholder="Group" value={newMod.group} onChange={(e) => setNewMod((x) => ({ ...x, group: e.target.value }))} aria-label="New modifier group" />
            <input className="input tabular-nums" inputMode="decimal" placeholder={`Price ${symbol}`} value={newMod.price} onChange={(e) => setNewMod((x) => ({ ...x, price: e.target.value }))} aria-label="New modifier price" />
            <button type="button" className="btn btn-primary" disabled={busy || newMod.name.trim() === ''} onClick={addNew}>
              <Plus size={16} /> Add
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
