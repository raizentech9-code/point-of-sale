import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, Search, ShoppingCart, X } from 'lucide-react';
import type { CartLine, Discount, HeldOrder, Modifier, OrderMode, Product, Sale, Category, Shift } from '../types';
import { useApp } from '../state/AppContext';
import {
  addLineToCart,
  cartLineFromProduct,
  computeTotals,
  describeDiscount,
  modifierTotal,
  newId,
  removeLine,
  setLineQty,
  validateDiscount,
} from '../lib/cart';
import { formatMoney, parseAmount, toMajorString } from '../lib/money';
import { listCategories, listHeldOrders, listModifiers, listProducts, getOpenShift, saveHeldOrder } from '../db/repo';
import { CartPanel } from '../components/CartPanel';
import { CheckoutModal } from '../components/CheckoutModal';
import { HeldOrdersModal } from '../components/HeldOrdersModal';
import { ReceiptModal } from '../components/Receipt';
import { ErrorBanner, Modal } from '../components/ui';

const CART_KEY = 'pos:cart:v1';

interface CartState {
  lines: CartLine[];
  cartDiscount: Discount | null;
  orderMode: OrderMode;
  tableNo: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  heldOrderId: string | null;
  heldLabel: string;
}

const EMPTY_CART: CartState = {
  lines: [],
  cartDiscount: null,
  orderMode: 'dine_in',
  tableNo: '',
  customerName: '',
  customerPhone: '',
  customerAddress: '',
  heldOrderId: null,
  heldLabel: '',
};

function loadCart(): CartState {
  try {
    const raw = localStorage.getItem(CART_KEY);
    if (!raw) return EMPTY_CART;
    const parsed = JSON.parse(raw) as Partial<CartState>;
    if (!Array.isArray(parsed.lines)) return EMPTY_CART;
    return { ...EMPTY_CART, ...parsed, lines: parsed.lines };
  } catch {
    return EMPTY_CART;
  }
}

function saveCart(cart: CartState): void {
  try {
    if (cart.lines.length === 0 && !cart.heldOrderId && !cart.tableNo) {
      localStorage.removeItem(CART_KEY);
    } else {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    }
  } catch {
    // storage full or unavailable: cart still lives in memory
  }
}

export function RegisterPage({ onGoShifts }: { onGoShifts: () => void }) {
  const { settings, user, revision, refresh, toast } = useApp();
  const sym = settings.currencySymbol || '₵';
  const m = (v: number) => formatMoney(v, sym);

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [modifiers, setModifiers] = useState<Modifier[]>([]);
  const [held, setHeld] = useState<HeldOrder[]>([]);
  const [openShift, setOpenShift] = useState<Shift | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);

  const [cart, setCart] = useState<CartState>(() => loadCart());
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [tabsOpen, setTabsOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [discountOpen, setDiscountOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const cartRef = useRef<CartState>(cart);
  cartRef.current = cart;

  useEffect(() => {
    saveCart(cart);
  }, [cart]);

  const loadData = useCallback(async () => {
    const [prods, cats, mods, heldOrders, shift] = await Promise.all([
      listProducts(),
      listCategories(),
      listModifiers(),
      listHeldOrders(),
      getOpenShift(),
    ]);
    setProducts(prods);
    setCategories(cats);
    setModifiers(mods);
    setHeld(heldOrders);
    setOpenShift(shift);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, revision]);

  // "/" focuses search from anywhere outside a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const totals = useMemo(() => computeTotals(cart.lines, cart.cartDiscount, settings.taxRateBp), [cart.lines, cart.cartDiscount, settings.taxRateBp]);

  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => p.active)
      .filter((p) => activeCategory === 'all' || p.categoryId === activeCategory)
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q))
      .sort((a, b) => {
        const sa = categoryById.get(a.categoryId)?.sort ?? 99;
        const sb = categoryById.get(b.categoryId)?.sort ?? 99;
        return sa - sb || a.name.localeCompare(b.name);
      });
  }, [products, activeCategory, search, categoryById]);

  const inCartQty = useCallback(
    (productId: string) => cartRef.current.lines.filter((l) => l.productId === productId).reduce((a, l) => a + l.qty, 0),
    []
  );

  const addProduct = useCallback(
    (product: Product) => {
      const already = inCartQty(product.id);
      if (product.trackStock && already + 1 > product.stockQty) {
        toast(product.stockQty <= 0 ? `${product.name} is out of stock.` : `Only ${product.stockQty} × ${product.name} in stock.`, 'error');
        return;
      }
      setCart((c) => ({ ...c, lines: addLineToCart(c.lines, product, 1) }));
    },
    [inCartQty, toast]
  );

  const changeQty = useCallback(
    (lineId: string, qty: number) => {
      setCart((c) => {
        const line = c.lines.find((l) => l.lineId === lineId);
        if (!line) return c;
        if (qty > line.qty) {
          const product = products.find((p) => p.id === line.productId);
          const already = c.lines.filter((l) => l.productId === line.productId).reduce((a, l) => a + l.qty, 0);
          if (product?.trackStock && already + (qty - line.qty) > product.stockQty) {
            toast(`Only ${product.stockQty} × ${product.name} in stock.`, 'error');
            return c;
          }
        }
        return { ...c, lines: setLineQty(c.lines, lineId, qty) };
      });
    },
    [products, toast]
  );

  const patchCart = useCallback((patch: Partial<CartState>) => setCart((c) => ({ ...c, ...patch })), []);

  const clearCart = useCallback(() => {
    setCart(EMPTY_CART);
    try {
      localStorage.removeItem(CART_KEY);
    } catch {
      // ignore
    }
  }, []);

  const computeHeldLabel = (c: CartState): string => {
    if (c.orderMode === 'dine_in') return c.tableNo.trim() ? `Table ${c.tableNo.trim()}` : 'Dine-in tab';
    if (c.orderMode === 'delivery') return c.customerName.trim() ? `Delivery - ${c.customerName.trim()}` : 'Delivery';
    return c.customerName.trim() ? `Takeaway - ${c.customerName.trim()}` : 'Takeaway';
  };

  const handleHold = useCallback(async () => {
    if (!user || cartRef.current.lines.length === 0) return;
    const c = cartRef.current;
    const label = c.heldOrderId && c.heldLabel ? c.heldLabel : computeHeldLabel(c);
    try {
      const saved = await saveHeldOrder(
        {
          id: c.heldOrderId ?? undefined,
          label,
          orderMode: c.orderMode,
          tableNo: c.tableNo,
          customerName: c.customerName,
          customerPhone: c.customerPhone,
          customerAddress: c.customerAddress,
          lines: c.lines,
          cartDiscount: c.cartDiscount,
        },
        { id: user.id, name: user.name, role: user.role }
      );
      setCart((prev) => ({ ...prev, heldOrderId: saved.id, heldLabel: saved.label }));
      toast(`Saved as "${saved.label}". Resume it from Tabs.`);
      setHeld(await listHeldOrders());
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not hold the order', 'error');
    }
  }, [toast, user]);

  const resumeHeld = useCallback(
    (h: HeldOrder) => {
      setCart({
        lines: h.lines.map((l) => ({ ...l, modifiers: l.modifiers.map((x) => ({ ...x })) })),
        cartDiscount: h.cartDiscount,
        orderMode: h.orderMode,
        tableNo: h.tableNo,
        customerName: h.customerName,
        customerPhone: h.customerPhone,
        customerAddress: h.customerAddress,
        heldOrderId: h.id,
        heldLabel: h.label,
      });
      setTabsOpen(false);
      setMobileCartOpen(false);
      toast(`Resumed "${h.label}"`);
    },
    [toast]
  );

  const reloadHeld = useCallback(async () => {
    setHeld(await listHeldOrders());
  }, []);

  const onCheckoutComplete = useCallback(
    (sale: Sale) => {
      setCheckoutOpen(false);
      setMobileCartOpen(false);
      setReceiptSale(sale);
      clearCart();
      toast(`Sale ${sale.receiptNo} completed — ${m(sale.total)}`);
      refresh();
      void loadData();
    },
    [clearCart, loadData, refresh, toast]
  );

  const editingLine = editingLineId ? cart.lines.find((l) => l.lineId === editingLineId) ?? null : null;

  const cartPanel = (onCloseMobile?: () => void) => (
    <CartPanel
      lines={cart.lines}
      cartDiscount={cart.cartDiscount}
      totals={totals}
      settings={settings}
      orderMode={cart.orderMode}
      setOrderMode={(mode) => patchCart({ orderMode: mode })}
      tableNo={cart.tableNo}
      setTableNo={(v) => patchCart({ tableNo: v })}
      customerName={cart.customerName}
      setCustomerName={(v) => patchCart({ customerName: v })}
      customerPhone={cart.customerPhone}
      setCustomerPhone={(v) => patchCart({ customerPhone: v })}
      customerAddress={cart.customerAddress}
      setCustomerAddress={(v) => patchCart({ customerAddress: v })}
      heldOrderId={cart.heldOrderId}
      heldLabel={cart.heldLabel || computeHeldLabel(cart)}
      heldCount={held.length}
      hasOpenShift={Boolean(openShift)}
      onOpenTabs={() => setTabsOpen(true)}
      onEditLine={(id) => setEditingLineId(id)}
      onQty={changeQty}
      onRemove={(id) => setCart((c) => ({ ...c, lines: removeLine(c.lines, id) }))}
      onDiscount={() => setDiscountOpen(true)}
      onHold={() => void handleHold()}
      onClear={clearCart}
      onCheckout={() => setCheckoutOpen(true)}
      onGoShifts={onGoShifts}
      onCloseMobile={onCloseMobile}
    />
  );

  return (
    <div className="flex flex-col gap-4 pb-24 lg:pb-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_390px]">
        <section className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                ref={searchRef}
                data-testid="register-search"
                className="input pl-10 pr-12"
                placeholder="Search products, SKU or barcode…  (press /)"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && visibleProducts.length > 0) {
                    e.preventDefault();
                    addProduct(visibleProducts[0]);
                  }
                  if (e.key === 'Escape') {
                    setSearch('');
                    searchRef.current?.blur();
                  }
                }}
                aria-label="Search products"
              />
              {search && (
                <button type="button" className="absolute right-1 top-1/2 -translate-y-1/2 btn btn-ghost btn-icon" onClick={() => setSearch('')} aria-label="Clear search">
                  <X size={18} />
                </button>
              )}
            </div>
            <button type="button" className="btn lg:hidden" onClick={() => setTabsOpen(true)}>
              Tabs ({held.length})
            </button>
          </div>

          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Categories">
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === 'all'}
              className={`chip min-h-[44px] shrink-0 px-4 text-sm ${activeCategory === 'all' ? 'chip-active' : ''}`}
              onClick={() => setActiveCategory('all')}
            >
              All
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={activeCategory === c.id}
                data-testid={`category-${c.id}`}
                className={`chip min-h-[44px] shrink-0 px-4 text-sm ${activeCategory === c.id ? 'chip-active' : ''}`}
                onClick={() => setActiveCategory(c.id)}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: c.color }} />
                {c.name}
              </button>
            ))}
          </div>

          {!loaded ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-32 animate-pulse rounded-2xl bg-card" />
              ))}
            </div>
          ) : visibleProducts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center text-sm text-muted">
              No products match{search ? ` “${search}”` : ' this category'}.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4" data-testid="product-grid">
              {visibleProducts.map((p) => {
                const out = p.trackStock && p.stockQty <= 0;
                const low = p.trackStock && p.stockQty > 0 && p.stockQty <= p.lowStockThreshold;
                const inCart = inCartQty(p.id);
                const cat = categoryById.get(p.categoryId);
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`product-${p.id}`}
                    data-product-name={p.name}
                    disabled={out}
                    onClick={() => addProduct(p)}
                    className={`group relative flex min-h-[128px] flex-col justify-between overflow-hidden rounded-2xl border border-line bg-card p-3 text-left transition active:scale-[0.97] ${
                      out ? 'cursor-not-allowed opacity-45' : 'hover:border-brand hover:shadow-glow'
                    }`}
                    aria-label={`Add ${p.name} ${m(p.price)}`}
                  >
                    <span className="absolute left-0 top-0 h-full w-1" style={{ background: cat?.color ?? '#f5b83d', opacity: 0.8 }} />
                    <div className="flex items-start justify-between gap-2 pl-1.5">
                      <span className="text-3xl leading-none" aria-hidden="true">
                        {p.emoji || '🍽️'}
                      </span>
                      {inCart > 0 && (
                        <span className="badge bg-brand text-brand-ink" data-testid="in-cart-badge">
                          {inCart} in cart
                        </span>
                      )}
                    </div>
                    <div className="pl-1.5">
                      <div className="line-clamp-2 text-sm font-bold leading-snug text-ink">{p.name}</div>
                      <div className="mt-1 text-base font-extrabold tabular-nums text-brand">{m(p.price)}</div>
                      <div className="mt-1 flex">
                        {!p.trackStock ? (
                          <span className="badge bg-surface text-muted">Made to order</span>
                        ) : out ? (
                          <span className="badge bg-bad/15 text-bad">Out</span>
                        ) : low ? (
                          <span className="badge bg-warn/15 text-warn" data-testid="low-stock-badge">
                            {p.stockQty} left
                          </span>
                        ) : (
                          <span className="whitespace-nowrap text-[11px] font-medium text-muted">{p.stockQty} in stock</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <aside className="hidden lg:block">
          <div className="sticky top-4 h-[calc(100vh-6.5rem)]">{cartPanel()}</div>
        </aside>
      </div>

      {cart.lines.length > 0 && (
        <div className="fixed inset-x-3 bottom-[76px] z-30 lg:hidden">
          <button type="button" className="btn btn-primary min-h-[56px] w-full justify-between px-5 text-base shadow-2xl" onClick={() => setMobileCartOpen(true)} data-testid="mobile-cart-bar">
            <span className="flex items-center gap-2">
              <ShoppingCart size={20} /> {totals.itemCount} item{totals.itemCount === 1 ? '' : 's'}
            </span>
            <span className="font-black tabular-nums">{m(totals.total)} · View cart</span>
          </button>
        </div>
      )}

      <Modal open={mobileCartOpen} onClose={() => setMobileCartOpen(false)} title="Order" size="lg">
        <div className="max-h-[68vh]">{cartPanel(() => setMobileCartOpen(false))}</div>
      </Modal>

      <HeldOrdersModal open={tabsOpen} onClose={() => setTabsOpen(false)} held={held} settings={settings} onResume={resumeHeld} onChanged={() => void reloadHeld()} />

      {user && (
        <CheckoutModal
          open={checkoutOpen}
          onClose={() => setCheckoutOpen(false)}
          lines={cart.lines}
          cartDiscount={cart.cartDiscount}
          total={totals.total}
          orderMode={cart.orderMode}
          tableNo={cart.tableNo}
          customerName={cart.customerName}
          customerPhone={cart.customerPhone}
          customerAddress={cart.customerAddress}
          heldOrderId={cart.heldOrderId}
          heldLabel={cart.heldLabel || computeHeldLabel(cart)}
          settings={settings}
          user={user}
          onComplete={onCheckoutComplete}
        />
      )}

      {editingLine && (
        <LineEditorModal
          line={editingLine}
          modifiers={modifiers}
          product={products.find((p) => p.id === editingLine.productId)}
          symbol={sym}
          onClose={() => setEditingLineId(null)}
          onSave={(patch) => {
            setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.lineId === editingLine.lineId ? { ...l, ...patch } : l)) }));
            setEditingLineId(null);
          }}
        />
      )}

      <DiscountModal
        open={discountOpen}
        discount={cart.cartDiscount}
        symbol={sym}
        onClose={() => setDiscountOpen(false)}
        onApply={(d) => {
          patchCart({ cartDiscount: d });
          setDiscountOpen(false);
        }}
      />

      <ReceiptModal sale={receiptSale} open={receiptSale !== null} onClose={() => setReceiptSale(null)} title="Sale complete — receipt" />
    </div>
  );
}

function LineEditorModal({
  line,
  modifiers,
  product,
  symbol,
  onClose,
  onSave,
}: {
  line: CartLine;
  modifiers: Modifier[];
  product: Product | undefined;
  symbol: string;
  onClose: () => void;
  onSave: (patch: Partial<CartLine>) => void;
}) {
  const available = useMemo(() => {
    const allowed = new Set(product?.modifierIds ?? []);
    for (const m of line.modifiers) allowed.add(m.id);
    return modifiers.filter((m) => allowed.has(m.id));
  }, [modifiers, product, line.modifiers]);

  const [selected, setSelected] = useState<string[]>(() => line.modifiers.map((m) => m.id));
  const [note, setNote] = useState(line.note);
  const [qty, setQty] = useState(line.qty);
  const [discType, setDiscType] = useState<'percent' | 'fixed'>(line.discount?.type ?? 'percent');
  const [discValue, setDiscValue] = useState(line.discount ? (line.discount.type === 'percent' ? String(line.discount.value) : toMajorString(line.discount.value)) : '');
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string) => setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const save = () => {
    const chosen = available
      .filter((m) => selected.includes(m.id))
      .map((m) => ({ id: m.id, name: m.name, priceDelta: m.priceDelta }));
    // Keep any already-applied modifier that is no longer in the catalogue list.
    for (const old of line.modifiers) {
      if (selected.includes(old.id) && !chosen.some((c) => c.id === old.id)) chosen.push(old);
    }
    let discount: Discount | null = null;
    if (discValue.trim() !== '') {
      const problem = validateDiscount(discType, discType === 'fixed' ? (parseAmount(discValue) === null ? 'x' : '1') : discValue);
      if (problem && discType === 'percent') {
        setError(problem);
        return;
      }
      if (discType === 'percent') discount = { type: 'percent', value: Number(discValue) };
      else {
        const pesewas = parseAmount(discValue);
        if (pesewas === null || pesewas < 0) {
          setError('Enter a valid discount amount');
          return;
        }
        discount = { type: 'fixed', value: pesewas };
      }
    }
    onSave({ modifiers: chosen, note: note.trim(), qty: Math.max(1, qty), discount });
  };

  const preview = cartLineFromProduct(
    { ...(product ?? { id: line.productId, name: line.name, categoryId: line.categoryId, price: line.unitPrice, costPrice: line.costPrice, sku: '', barcode: '', trackStock: false, stockQty: 0, lowStockThreshold: 0, modifierIds: [], emoji: '', active: true, createdAt: '', updatedAt: '' }) },
    available.filter((m) => selected.includes(m.id)).map((m) => ({ id: m.id, name: m.name, priceDelta: m.priceDelta })),
    '',
    qty
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={line.name}
      subtitle={`Unit price ${formatMoney(line.unitPrice, symbol)}${modifierTotal(line.modifiers) ? ` + modifiers ${formatMoney(modifierTotal(line.modifiers), symbol)}` : ''}`}
      onSubmit={save}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save item
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <ErrorBanner message={error} />}
        <div>
          <span className="label">Modifiers</span>
          {available.length === 0 ? (
            <div className="text-sm text-muted">No modifiers for this product. Add some in Inventory → Modifiers.</div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {available.map((mod) => (
                <button
                  key={mod.id}
                  type="button"
                  data-testid={`modifier-${mod.id}`}
                  aria-pressed={selected.includes(mod.id)}
                  onClick={() => toggle(mod.id)}
                  className={`chip min-h-[44px] px-4 text-sm ${selected.includes(mod.id) ? 'chip-active' : ''}`}
                >
                  {mod.name}
                  {mod.priceDelta > 0 ? ` +${formatMoney(mod.priceDelta, symbol)}` : ''}
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <label className="label" htmlFor="line-note">
            Note for the kitchen / bar
          </label>
          <input
            id="line-note"
            data-testid="line-note"
            className="input"
            placeholder='e.g. "extra spicy", "no ice"'
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <span className="label">Quantity</span>
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-icon" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease quantity">
                <Minus size={18} />
              </button>
              <span className="min-w-[48px] text-center text-xl font-extrabold tabular-nums" data-testid="line-qty">
                {qty}
              </span>
              <button type="button" className="btn btn-icon" onClick={() => setQty((q) => Math.min(999, q + 1))} aria-label="Increase quantity">
                <Plus size={18} />
              </button>
            </div>
          </div>
          <div>
            <span className="label">Line discount</span>
            <div className="flex gap-2">
              <div className="inline-flex rounded-xl border border-line bg-surface p-1">
                <button
                  type="button"
                  className={`min-h-[44px] rounded-lg px-3 text-sm font-bold ${discType === 'percent' ? 'bg-brand text-brand-ink' : 'text-muted'}`}
                  onClick={() => setDiscType('percent')}
                >
                  %
                </button>
                <button
                  type="button"
                  className={`min-h-[44px] rounded-lg px-3 text-sm font-bold ${discType === 'fixed' ? 'bg-brand text-brand-ink' : 'text-muted'}`}
                  onClick={() => setDiscType('fixed')}
                >
                  {symbol}
                </button>
              </div>
              <input
                className="input"
                inputMode="decimal"
                placeholder={discType === 'percent' ? '0' : '0.00'}
                value={discValue}
                onChange={(e) => setDiscValue(e.target.value)}
                aria-label="Line discount value"
                data-testid="line-discount-value"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-bg px-3.5 py-3">
          <span className="text-sm text-muted">Line total</span>
          <span className="text-lg font-extrabold tabular-nums">
            {formatMoney(
              Math.max(
                0,
                (preview.unitPrice + preview.modifiers.reduce((a, x) => a + x.priceDelta, 0)) * preview.qty -
                  (discValue.trim() === ''
                    ? 0
                    : discType === 'percent'
                      ? Math.round(((preview.unitPrice + preview.modifiers.reduce((a, x) => a + x.priceDelta, 0)) * preview.qty * Math.min(100, Math.max(0, Number(discValue) || 0))) / 100)
                      : Math.min((preview.unitPrice + preview.modifiers.reduce((a, x) => a + x.priceDelta, 0)) * preview.qty, Math.max(0, parseAmount(discValue) ?? 0)))
              ),
              symbol
            )}
          </span>
        </div>
        <div className="text-xs text-muted">Reminder: {describeDiscount(line.discount)} on this line. New items get a fresh id when saved from the catalogue.</div>
      </div>
    </Modal>
  );
}

function DiscountModal({
  open,
  discount,
  symbol,
  onClose,
  onApply,
}: {
  open: boolean;
  discount: Discount | null;
  symbol: string;
  onClose: () => void;
  onApply: (d: Discount | null) => void;
}) {
  const [type, setType] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setType(discount?.type ?? 'percent');
      setValue(discount ? (discount.type === 'percent' ? String(discount.value) : toMajorString(discount.value)) : '');
      setError(null);
    }
  }, [open, discount]);

  const apply = () => {
    if (type === 'percent') {
      const problem = validateDiscount('percent', value);
      if (problem) {
        setError(problem);
        return;
      }
      if (Number(value) === 0) {
        onApply(null);
        return;
      }
      onApply({ type: 'percent', value: Number(value) });
    } else {
      const pesewas = parseAmount(value);
      if (pesewas === null || pesewas < 0) {
        setError('Enter a valid discount amount');
        return;
      }
      onApply(pesewas === 0 ? null : { type: 'fixed', value: pesewas });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bill discount"
      subtitle={discount ? `Current: ${describeDiscount(discount)}` : 'No discount on this bill'}
      size="sm"
      onSubmit={apply}
      footer={
        <>
          {discount && (
            <button type="button" className="btn btn-danger mr-auto" onClick={() => onApply(null)}>
              Remove
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Apply discount
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <ErrorBanner message={error} />}
        <div className="inline-flex w-fit rounded-xl border border-line bg-surface p-1">
          <button
            type="button"
            className={`min-h-[44px] rounded-lg px-5 text-sm font-bold ${type === 'percent' ? 'bg-brand text-brand-ink' : 'text-muted'}`}
            onClick={() => setType('percent')}
          >
            Percent (%)
          </button>
          <button
            type="button"
            data-testid="discount-type-fixed"
            className={`min-h-[44px] rounded-lg px-5 text-sm font-bold ${type === 'fixed' ? 'bg-brand text-brand-ink' : 'text-muted'}`}
            onClick={() => setType('fixed')}
          >
            Fixed ({symbol})
          </button>
        </div>
        <div>
          <label className="label" htmlFor="bill-discount-value">
            {type === 'percent' ? 'Discount percent' : `Discount amount (${symbol})`}
          </label>
          <input
            id="bill-discount-value"
            data-testid="bill-discount-value"
            className="input text-lg font-bold tabular-nums"
            inputMode="decimal"
            placeholder={type === 'percent' ? 'e.g. 10' : 'e.g. 5.00'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          />
        </div>
        <p className="text-xs text-muted">Discounts are recorded in the audit log with the cashier name and amount.</p>
      </div>
    </Modal>
  );
}

export { newId };
