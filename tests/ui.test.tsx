// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/App';
import { destroyDb, useDbName } from '../src/db/db';
import {
  getProduct,
  listAudit,
  listHeldOrders,
  listRefunds,
  listSales,
  getOpenShift,
  previewZReport,
} from '../src/db/repo';
import { summarizeSales } from '../src/db/auditCore';
import { inRange, resolveRange } from '../src/lib/dates';
import { formatMoney } from '../src/lib/money';
import { paymentTotalPesewas } from './helpers';

const DB = `pos-ui-${Math.random().toString(36).slice(2)}`;

async function enterPin(user: ReturnType<typeof userEvent.setup>, pin: string) {
  for (const digit of pin) {
    await user.click(await screen.findByRole('button', { name: `Digit ${digit}` }));
  }
}

beforeAll(async () => {
  await useDbName(DB);
  localStorage.clear();
});

afterAll(async () => {
  cleanup();
  await destroyDb(DB);
});

describe('Point of Sale UI flows', () => {
  it('launches fresh with seed data, logs in admin, opens settings and logs out', async () => {
    const user = userEvent.setup();
    render(<App />);

    // Fresh launch shows the PIN pad (after seeding).
    expect(await screen.findByText('Enter your 4-digit PIN', {}, { timeout: 8000 })).toBeTruthy();
    await enterPin(user, '1234');

    expect(await screen.findByTestId('nav-settings')).toBeTruthy();
    await user.click(screen.getByTestId('nav-settings'));
    expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeTruthy();
    expect(screen.getByText(/Business profile & receipts/)).toBeTruthy();
    expect(screen.getByTestId('settings-name')).toBeTruthy();
    // Seeded business name shows on the settings form.
    expect((screen.getByTestId('settings-name') as HTMLInputElement).value).toBe('My Business');

    await user.click(screen.getByTestId('logout'));
    expect(await screen.findByText('Enter your 4-digit PIN')).toBeTruthy();
  });

  it('rejects a wrong PIN and gives the cashier no settings, inventory or dashboard access', async () => {
    const user = userEvent.setup();
    await enterPin(user, '9999');
    expect(await screen.findByText(/Wrong PIN/)).toBeTruthy();

    await enterPin(user, '3456');
    expect(await screen.findByTestId('nav-register')).toBeTruthy();
    // Cashier navigation: register, sales, shifts only.
    expect(screen.queryByTestId('nav-settings')).toBeNull();
    expect(screen.queryByTestId('nav-inventory')).toBeNull();
    expect(screen.queryByTestId('nav-dashboard')).toBeNull();
    expect(screen.queryByTestId('nav-audit')).toBeNull();
    expect(screen.getByTestId('nav-orders')).toBeTruthy();
    expect(screen.getByTestId('nav-shifts')).toBeTruthy();
    expect(await screen.findByTestId('product-prd_jollof')).toBeTruthy();
  });

  it('runs a full sale: items + modifier + note + discount, hold to table, resume, split cash + MoMo, receipt, stock and dashboard', async () => {
    const user = userEvent.setup();
    const jollofBefore = (await getProduct('prd_jollof'))!.stockQty;
    const mojitoBefore = (await getProduct('prd_mojito'))!.stockQty;

    // No shift open yet in this fresh DB: open one from the register hint link.
    await user.click(screen.getByText('Open a shift'));
    expect(await screen.findByTestId('opening-float')).toBeTruthy();
    await user.clear(screen.getByTestId('opening-float'));
    await user.type(screen.getByTestId('opening-float'), '200');
    await user.click(screen.getByTestId('open-shift'));
    await waitFor(async () => expect(await getOpenShift()).toBeDefined());
    await user.click(screen.getByTestId('nav-register'));
    expect(await screen.findByTestId('product-prd_jollof')).toBeTruthy();

    // Add Jollof and customise it: modifier + note.
    await user.click(screen.getByTestId('product-prd_jollof'));
    await user.click(await screen.findByRole('button', { name: 'Jollof Rice & Chicken' }));
    const editor = await screen.findByRole('dialog');
    await user.click(within(editor).getByTestId('modifier-mod_extra_spicy'));
    await user.type(within(editor).getByTestId('line-note'), 'extra spicy, no onions');
    await user.click(within(editor).getByRole('button', { name: 'Save item' }));

    // Add a Mojito with "no ice".
    await user.click(screen.getByTestId('product-prd_mojito'));
    await user.click(await screen.findByRole('button', { name: 'Mojito' }));
    const editor2 = await screen.findByRole('dialog');
    await user.click(within(editor2).getByTestId('modifier-mod_no_ice'));
    await user.type(within(editor2).getByTestId('line-note'), 'no ice');
    await user.click(within(editor2).getByRole('button', { name: 'Save item' }));

    // Both customised lines are shown with their chips.
    expect(screen.getByText('Extra spicy')).toBeTruthy();
    expect(screen.getByText('No ice')).toBeTruthy();
    expect(screen.getByText('“extra spicy, no onions”')).toBeTruthy();

    // 10% bill discount: 13500 -> -1350 = 12150; VAT 15% = 1822.5 -> 1823; total 13973.
    await user.click(screen.getByTestId('cart-discount'));
    const discountModal = await screen.findByRole('dialog');
    await user.type(within(discountModal).getByTestId('bill-discount-value'), '10');
    await user.click(within(discountModal).getByRole('button', { name: 'Apply discount' }));
    expect(screen.getByTestId('cart-total').textContent).toBe(formatMoney(13973));

    // Hold the tab at table 7, clear the register, then resume from Tabs.
    await user.type(screen.getByTestId('table-no'), '7');
    await user.click(screen.getByTestId('hold-order'));
    await waitFor(async () => expect((await listHeldOrders()).length).toBe(1));
    const held = (await listHeldOrders())[0];
    expect(held.label).toBe('Table 7');
    expect(held.lines).toHaveLength(2);
    expect(held.cartDiscount).toEqual({ type: 'percent', value: 10 });

    await user.click(screen.getByRole('button', { name: 'Clear cart' }));
    expect(screen.getByTestId('cart-lines').textContent).toMatch(/Tap products/);

    await user.click(screen.getByTestId('open-tabs'));
    const tabsModal = await screen.findByRole('dialog');
    expect(within(tabsModal).getByText('Table 7')).toBeTruthy();
    await user.click(within(tabsModal).getByRole('button', { name: /Resume/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('cart-total').textContent).toBe(formatMoney(13973));
    expect(screen.getByText('Editing tab')).toBeTruthy();

    // Checkout: split cash 100.00 + MoMo for the balance.
    await user.click(screen.getByTestId('open-checkout'));
    const checkout = await screen.findByRole('dialog');
    await user.type(within(checkout).getByTestId('cash-tendered'), '100');
    // Cash applied is min(100.00, 139.73) = 100.00, so change is 0.
    expect(within(checkout).getByTestId('cash-change').textContent).toBe(formatMoney(0));
    await user.click(within(checkout).getByTestId('add-payment'));
    expect(within(checkout).getByTestId('checkout-remaining').textContent).toBe(formatMoney(3973));

    await user.click(within(checkout).getByTestId('method-momo'));
    await user.type(within(checkout).getByTestId('momo-phone'), '0244123456');
    await user.type(within(checkout).getByTestId('momo-ref'), 'MOMO-UI-1');
    await user.click(within(checkout).getByTestId('charge-button'));

    // Receipt renders with all key details.
    expect(await screen.findByText('Sale complete — receipt', {}, { timeout: 5000 })).toBeTruthy();
    const receiptDialog = await screen.findByRole('dialog');
    const receipt = within(receiptDialog).getByTestId('receipt');
    expect(receipt.textContent).toContain('My Business');
    expect(receipt.textContent).toContain('Jollof Rice & Chicken');
    expect(receipt.textContent).toContain('+ Extra spicy');
    expect(receipt.textContent).toContain('Note: extra spicy, no onions');
    expect(receipt.textContent).toContain('+ No ice');
    expect(receipt.textContent).toContain('Table 7');
    expect(receipt.textContent).toContain('MTN MoMo');
    expect(receipt.textContent).toContain('MOMO-UI-1');
    expect(receipt.textContent).toContain('Confirmed');
    expect(receipt.textContent).toContain(formatMoney(13973));
    expect(receipt.textContent).toContain('Kofi Boateng');
    expect(receipt.textContent).toContain('Powered by Point of Sale');
    expect(receipt.textContent).not.toMatch(/saleslip/i);
    // Print area exists for the thermal printer media query.
    expect(document.getElementById('print-area')?.textContent).toContain('Jollof Rice & Chicken');
    await user.click(within(receiptDialog).getByRole('button', { name: 'Close dialog' }));

    // Stock decremented and the held tab consumed.
    await waitFor(async () => expect((await getProduct('prd_jollof'))!.stockQty).toBe(jollofBefore - 1));
    expect((await getProduct('prd_mojito'))!.stockQty).toBe(mojitoBefore - 1);
    expect(await listHeldOrders()).toHaveLength(0);

    // Sale persisted with the right totals and payments; audit log has the discount.
    const sales = await listSales();
    const sale = sales[0];
    expect(sale.total).toBe(13973);
    expect(sale.cartDiscountAmount).toBe(1350);
    expect(sale.taxAmount).toBe(1823);
    expect(sale.payments).toHaveLength(2);
    expect(sale.payments[0]).toMatchObject({ method: 'cash', amount: 10000, change: 0 });
    expect(sale.payments[1]).toMatchObject({ method: 'momo', amount: 3973, momoPhone: '0244123456', momoRef: 'MOMO-UI-1', momoStatus: 'confirmed' });
    expect(paymentTotalPesewas(sale.payments)).toBe(sale.total);
    expect(sale.orderMode).toBe('dine_in');
    expect(sale.tableNo).toBe('7');
    expect(sale.receiptNo).toBe('POS-0000' + String(sales.length).padStart(2, '0').slice(-2));

    const audit = await listAudit(200);
    expect(audit.some((a) => a.action === 'discount' && a.details?.receiptNo === sale.receiptNo)).toBe(true);

    // Expected cash in the open shift grew by the 100.00 cash part.
    const shift = (await getOpenShift())!;
    const z = (await previewZReport(shift.id, 0, 'guided'))!;
    expect(z.cashSales).toBe(10000);
    expect(z.netByMethod.momo).toBe(3973);
    expect(z.expectedCash).toBe(20000 + 10000);

    // Admin signs in and checks the dashboard totals include this sale.
    await user.click(screen.getByTestId('logout'));
    await enterPin(user, '1234');
    await user.click(await screen.findByTestId('nav-dashboard'));
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeTruthy();

    const range = resolveRange('today');
    const allSales = await listSales();
    const allRefunds = await listRefunds();
    const todays = summarizeSales(
      allSales.filter((s) => inRange(s.createdAt, range.from, range.to)),
      allRefunds.filter((r) => inRange(r.at, range.from, range.to))
    );
    expect(todays.netSales).toBeGreaterThanOrEqual(13973);
    // Net sales KPI, order count and AOV appear on the dashboard.
    await waitFor(() => expect(screen.getAllByText(formatMoney(todays.netSales)).length).toBeGreaterThan(0));
    expect(screen.getByText('Top items')).toBeTruthy();
    expect(screen.getByTestId('top-items').textContent).toContain('Jollof Rice & Chicken');
    expect(screen.getByTestId('hourly-chart')).toBeTruthy();
    expect(screen.getByTestId('payment-mix')).toBeTruthy();
    // Low stock alerts from seed (Bottled Water, Mint Shisha).
    expect(screen.getAllByText(/Bottled Water/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Mint Shisha/).length).toBeGreaterThan(0);

    // Sales CSV export triggers a download without errors.
    const downloads: string[] = [];
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = (blob: Blob) => {
      downloads.push(blob.type);
      return 'blob:test';
    };
    await user.click(screen.getByTestId('export-sales'));
    await waitFor(() => expect(downloads.length).toBe(1));
    expect(downloads[0]).toContain('text/csv');
    URL.createObjectURL = origCreate;
  });

  it('refunds a sale from the Sales page, restores stock and updates net sales', async () => {
    const user = userEvent.setup();
    await user.click(screen.getByTestId('nav-orders'));
    expect(await screen.findByRole('heading', { name: 'Sales & receipts', level: 1 })).toBeTruthy();

    const before = await listSales();
    const target = before[0];
    const jollofBefore = (await getProduct('prd_jollof'))!.stockQty;
    const summaryBefore = summarizeSales(before, await listRefunds());

    await user.click(await screen.findByTestId(`refund-${target.receiptNo}`));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByTestId('reversal-reason'), 'Cold food — customer complaint');
    await user.click(within(dialog).getByTestId('confirm-reversal'));

    await waitFor(async () => expect((await listSales())[0].status).toBe('refunded'), { timeout: 5000 });
    expect((await getProduct('prd_jollof'))!.stockQty).toBe(jollofBefore + 1);
    const after = summarizeSales(await listSales(), await listRefunds());
    expect(after.netSales).toBe(summaryBefore.netSales - target.total);
    expect(after.refundTotal).toBe(summaryBefore.refundTotal + target.total);
    const audit = await listAudit(200);
    expect(audit.some((a) => a.action === 'refund' && a.details?.receiptNo === target.receiptNo && a.summary.includes('Robert (Owner)'))).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // The audit page shows the refund entry.
    await user.click(screen.getByTestId('nav-audit'));
    expect(await screen.findByRole('heading', { name: 'Audit log', level: 1 })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/refunded POS-\d+/i).length).toBeGreaterThan(0));
  });

  it('closes the shift with an exact Z-report through the UI', async () => {
    const user = userEvent.setup();
    await user.click(screen.getByTestId('nav-shifts'));
    expect(await screen.findByRole('heading', { name: 'Shifts & cash drawer', level: 1 })).toBeTruthy();
    const shift = (await getOpenShift())!;
    const preview = (await previewZReport(shift.id, 0, 'guided'))!;
    expect(preview.cashSales).toBe(10000);
    expect(preview.cashRefunds).toBe(10000);
    expect(preview.expectedCash).toBe(20000);

    await user.click(screen.getByTestId('cash-drop'));
    const moveDialog = await screen.findByRole('dialog');
    await user.type(within(moveDialog).getByTestId('movement-amount'), '50');
    await user.type(within(moveDialog).getByTestId('movement-reason'), 'Drop to safe');
    await user.click(within(moveDialog).getByTestId('save-movement'));
    await waitFor(async () => {
      const z = (await previewZReport(shift.id, 0, 'guided'))!;
      expect(z.expectedCash).toBe(20000 - 5000);
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByTestId('close-shift'));
    const closeDialog = await screen.findByRole('dialog');
    expect(within(closeDialog).getByTestId('close-expected').textContent).toBe(formatMoney(15000));
    // Count 152.50: over by 2.50.
    await user.type(within(closeDialog).getByTestId('counted-cash'), '152.50');
    expect(within(closeDialog).getByTestId('over-short-preview').textContent).toBe(formatMoney(250));
    await user.click(within(closeDialog).getByTestId('confirm-close-shift'));

    const zDialog = await screen.findByTestId('z-report', {}, { timeout: 5000 });
    expect(within(await screen.findByRole('dialog')).getByTestId('z-over-short').textContent).toBe(formatMoney(250));
    expect(zDialog.textContent).toContain(formatMoney(15000));
    expect(zDialog.textContent).toContain(formatMoney(15250));
    expect(zDialog.textContent).toContain('MTN MoMo');
    expect(await getOpenShift()).toBeUndefined();
    const stored = (await import('../src/db/repo')).listShifts;
    const closed = (await stored()).find((s) => s.id === shift.id)!;
    expect(closed.status).toBe('closed');
    expect(closed.zReport?.expectedCash).toBe(15000);
    expect(closed.zReport?.countedCash).toBe(15250);
    expect(closed.zReport?.overShort).toBe(250);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('persists data and session across a reload (remount)', async () => {
    const salesBefore = (await listSales()).length;
    const productsBefore = (await import('../src/db/repo')).listProducts;
    const jollofBefore = (await getProduct('prd_jollof'))!.stockQty;
    cleanup();
    render(<App />);
    // Session is restored from local storage: admin lands inside the app, not on the PIN pad.
    expect(await screen.findByTestId('nav-dashboard', {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText('Enter your 4-digit PIN')).toBeNull();
    expect((await listSales()).length).toBe(salesBefore);
    expect((await getProduct('prd_jollof'))!.stockQty).toBe(jollofBefore);
    expect((await productsBefore()).length).toBeGreaterThanOrEqual(15);
    // Theme toggle works and does not lose data.
    const themeBefore = document.documentElement.dataset.theme;
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Toggle light and dark theme' })[0]);
    expect(document.documentElement.dataset.theme).not.toBe(themeBefore);
  });
});

