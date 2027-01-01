# Point of Sale

Offline-first Point of Sale web app for a Ghanaian bar / lounge and shop. Owner: Robert (Doe Labs, Ghana).

- Currency: GHS (₵ by default, editable in Settings). **All money is stored as integer pesewas** (1 GHS = 100 pesewas).
- Works with no internet. Every sale, stock change, shift and setting is saved to **IndexedDB** on the device. A refresh never loses data.
- Dark theme by default, light theme toggle in the header, login screen and sidebar.
- Touch-friendly: every button is at least 44px tall. Responsive for desktop, tablet and mobile.
- Neutral default business profile: name **My Business**, blank address and blank phone. Set your own details in **Settings → Business profile**; receipts and Z-reports use what you save there.

## Default PINs (seeded on first launch)

| Role | Name | PIN |
| --- | --- | --- |
| Owner / Admin | Robert (Owner) | **1234** |
| Manager | Ama Mensah | **2345** |
| Cashier | Kofi Boateng | **3456** |

PINs are stored hashed (SHA-256 with a random salt), never in plain text. Change them in **Settings → Staff & PINs**. A factory reset restores these defaults.

Role access:

- **Owner / Admin**: everything, including Settings, staff PINs, backup/restore and factory reset.
- **Manager**: Register, Sales (refunds and voids), Inventory, Shifts, Dashboard (reports, CSV export), Audit. No Settings.
- **Cashier**: Register, Sales (view and reprint receipts only), Shifts (open/close, cash drop, paid out). No refunds, no Settings, no Inventory, no Dashboard, no Audit.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

Other commands:

```bash
npm run typecheck  # TypeScript check
npm run build      # production build into dist/
npm run preview    # serve the production build on http://localhost:4173
npm test           # full Vitest suite (logic + database + UI flows)
```

## Deploy with Cloudflare Pages (free tier)

1. Push this folder to a GitHub (or GitLab) repository.
2. In the Cloudflare dashboard: **Workers & Pages → Create → Pages → Connect to Git** and pick the repo.
3. Build settings:
   - Framework preset: **Vite** (or None)
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Environment variable (optional): `NODE_VERSION=20`
4. Save and deploy. Cloudflare serves `dist/` on `https://<project>.pages.dev`. The `public/_headers` file adds a long cache for hashed assets and tells the browser to check `sw.js` for updates.

Direct upload alternative (no Git):

```bash
npm run build
npx wrangler pages deploy dist --project-name point-of-sale
```

No server, database or secrets are needed. The app is fully static. After the first load the service worker caches the app shell (`public/sw.js`), so the till keeps working offline.

## Architecture and key choices

- **Stack**: React 18 + Vite 5 + TypeScript (strict) + Tailwind CSS 3. Single-page, fully client-side. No backend, no accounts and no cloud dependency, so there is nothing to pay for and nothing to go down.
- **State**: one React context (`src/state/AppContext.tsx`) for boot, session, settings, theme and toasts. Each page loads its own data from IndexedDB and reloads on a `revision` counter bump after writes. Seeding is single-flight, so React Strict Mode does not seed twice.
- **Storage**: IndexedDB through `idb` (`src/db/db.ts`). One database `point-of-sale`, version 1, object stores: `settings, categories, modifiers, products, users, sales, refunds, shifts, cashMovements, stockAdjustments, heldOrders, audit, counters`. Browser storage keys: `pos:session`, `pos:theme`, `pos:cart:v1`.
- **Domain logic** is separate from React and unit tested:
  - `src/lib/money.ts`: parse/format, round-half-up to the pesewa (integer math, no floats for money).
  - `src/lib/cart.ts`: line totals with modifiers/notes, line and bill discounts (% or fixed), VAT on the discounted subtotal.
  - `src/db/auditCore.ts`: pure Z-report math and sales summaries (net sales, gross profit, AOV, refunds).
  - `src/db/repo.ts`: atomic transactions. `completeSale` checks the idempotency key first, recomputes totals, validates payments, checks and deducts stock, increments the receipt counter and writes the audit log in one transaction.
- **Double-charge protection**: the checkout modal creates one `clientOrderId` per open and locks the button while charging. The database also checks `clientOrderId` inside the transaction, so a retry returns the same sale and never deducts stock twice.
- **Receipts**: 58mm and 80mm thermal layouts (`@media print`, `#print-area` portal), logo slot, business details from Settings, receipt number, date/time, cashier, table/order type, items with modifiers and notes, tax, discount, payment breakdown, change and footer. Buttons: Print, Save PDF (opens a clean print window), Copy WhatsApp summary.
- **Refunds and voids** are stored as separate reversal records that carry the payment method split and the shift they happened in. They restore stock, write an audit entry and reduce net sales. The Z-report of the shift shows gross, refunds and net per method, so a closed shift stays unchanged after the fact.
- **Shifts**: one open shift at a time. Sales attach to the open shift. Cash drops and paid outs reduce expected cash. Close with guided or blind count; `expected = float + cash sales − cash refunds − drops − payouts`, `over/short = counted − expected`, to the pesewa.
- **Paystack adapter** (`src/lib/paystack.ts`): mode `manual`, `test` or `live` in Settings. Manual and test never need the network. Missing or invalid keys return a clear message instead of crashing. Only the public key (`pk_…`) is stored client-side; secret keys must never be put in a browser app.
- **Payments**: Cash (quick denominations, change calculation), MTN Mobile Money (payer phone, reference ID, pending/confirmed), Card, Bank transfer, and split payments (any mix, e.g. cash + MoMo).
- **UI components**: hand-written React + Tailwind in the style of Uiverse.io / React Bits (glow pills, pressed keypad, sheet modals) to avoid runtime dependencies. Charts are lightweight inline SVG/CSS. No UI library is loaded at runtime, so the bundle works offline.
- **Starter data** (`src/db/seed.ts`): 5 categories (Food, Drinks, Cocktails, Shisha/Extras, Takeaway), 25 products with GHS prices and cost prices, 8 modifiers, 3 staff accounts, about 34 sample sales across 7 days using all four payment methods (some with discounts), and one closed, balanced sample shift with a cash drop and a paid-out. Low-stock items (Bottled Water, Mint Shisha) are left low so alerts show on day one. The business profile starts as "My Business" with blank phone and address.
- **Backup**: full JSON export (all stores) and restore with validation. Factory reset is protected by the admin PIN and a confirm dialog.
- **Audit log**: voids, refunds, discounts (bill and line), price/cost edits, stock adjustments, shift open/close, shift overrides (when someone closes another user's shift), cash movements, settings changes, restores and resets.

## Project layout

```
src/
  App.tsx                  shell, navigation, role gating
  state/AppContext.tsx     boot (single-flight seed), session, settings, toasts
  components/              LoginScreen (PIN pad), CartPanel, CheckoutModal,
                           HeldOrdersModal, Receipt (+ ReceiptModal), ui primitives
  pages/                   RegisterPage, OrdersPage, InventoryPage, ShiftsPage,
                           DashboardPage, SettingsPage, AuditPage
  db/                      db.ts (schema), repo.ts (transactions), seed.ts,
                           auditCore.ts (Z-report + summary math), backup.ts
  lib/                     money, cart, receipt, exports (CSV), paystack, hash,
                           permissions, dates, csv
public/                    favicon, manifest, service worker, _headers
```

tests/                     logic.test.ts, db.test.ts, ui.test.tsx, boot.test.tsx

## Data notes

- Money is integer pesewas everywhere: product price 6500 = ₵65.00. Exports write decimal GHS (`65.00`) for spreadsheets.
- VAT defaults to 15% (`taxRateBp = 1500`) and is computed on the subtotal after all discounts, rounded half-up to the pesewa.
- Gross profit = net sales excluding VAT − cost of goods sold (net of refunded goods).
- Receipt numbers are sequential: `POS-000001`, `POS-000002`, …
- Export files are named `point-of-sale-sales-…csv`, `point-of-sale-inventory-…csv`, `point-of-sale-shifts-…csv` and `point-of-sale-backup-…json`.
- The IndexedDB database is per browser and per origin. Use **Settings → Export JSON backup** to move data to another device. Clearing browser site data deletes the database.
- `vite.config.ts` reads extra dev/preview hostnames from `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` (comma separated). Nothing is hard-coded.
