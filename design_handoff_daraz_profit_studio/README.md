# Handoff: Daraz Profit Studio

## Overview
Daraz Profit Studio is a weekly profit and order-item reconciliation tool for Pakistani Daraz sellers. A seller uploads a product cost catalog once, then drops in each weekly Daraz account statement. The app matches every order-item ledger line to its SKU cost and shows true net profit per statement, per SKU, per order and per line. Currency is PKR ("Rs"); all numbers use tabular figures.

Three main views: **Weekly Profit**, **Product Catalog**, **Returns & Penalties**. There is also an **empty onboarding state**, a **Storage & Cloud Sync modal** (Supabase auth) and a **toast stack**.

## About the Design Files
The files in this bundle are **design references created in HTML**. They are prototypes that show the intended look and behavior; they are not production code to copy directly. Recreate these designs in the target codebase's environment (e.g. React + Tailwind, Next.js, Vue) using its established patterns. If no codebase exists yet, a good fit is **React + TypeScript + Vite + Tailwind**, with **Supabase** for auth/storage and **SheetJS (xlsx)** + **PapaParse** for file parsing.

To view the prototypes, serve the folder over a local web server (e.g. `npx serve .`) and open `ProfitStudio.dc.html` (the interactive app) or `Profit Studio Frames.dc.html` (canvas showing desktop 1440 + mobile 390 frames of every view). Each file is a "Design Component": the markup lives inside `<x-dc>`, and the logic (sample-data generator + all calculations) lives in the `<script data-dc-script>` class at the bottom. **The calculation logic in that script is the best reference for the accounting rules** — read `genData()` and `renderVals()`.

## Fidelity
**High-fidelity.** Final colors, typography, spacing, copy and interactions. Recreate pixel-accurately. Sample data is synthetic but structurally realistic (real Daraz fee names, rates and sign conventions).

---

## Accounting Rules (core business logic)
Each statement is a list of **order-item legs**, each with raw **fee lines** `{feeName, amount(signed PKR), category}`. Payout of a leg = sum of its fee lines.

Leg statuses:
- `sale` — delivered in this statement.
- `later` — "Sale (Ret. Later)": delivered here, returned in a later statement.
- `return` — "Return Leg": reversal lines in a later statement, matched back to the original delivery by **Line ID** (cross-statement).
- `cancel` — "Cancel / Penalty": revenue = 0; may carry a Fulfilment Penalty Fee.

Fee categories → P&L rows:
| Category | Fee names (examples) |
|---|---|
| rev | Item Price Credit, Reversal Item Price |
| ship | Shipping Fee (Paid by Customer) +, Shipping Fee (Charged by Daraz) −, Shipping Fee Discount −, Return Shipping Fee − |
| plat | Commission, Payment Fee, Handling Fee, Free Shipping Max Fee, Reversal Commission +, Reversal Payment Fee + |
| promo | Seller Voucher, Daraz Coins Discount |
| tax | Income Tax Withholding, Sales Tax Withholding, Reversal Income Tax +, Reversal Sales Tax + |
| pen | Fulfilment Penalty Fee, Customer Cancellation (0) |
| overhead (statement-level, not tied to an order) | Sponsored Discovery Top-up, Storage Fee, Packaging Material (Daraz Store), Seller Center Adjustment |

Sample generator rates: commission 13.5% accessories / 9.5% electronics / 11.5% home; payment fee 2.15%; handling Rs 23; FSM 4% on enrolled SKUs; shipping charged Rs 149 / 159 / 199 by category; customer-paid shipping Rs 149 (40% of orders); income tax WHT 1%; sales tax WHT 1%.

Profit:
- **Daraz Net Payout** = Σ all fee lines in view + overhead. Must equal the bank payout.
- **COGS** charged only on delivered units (`sale` + `later`): item cost + packaging cost from the catalog (matched on Seller SKU). Canceled = Rs 0 COGS. VAT is already inside price; never added again.
- **Return legs**: if marked *Resellable*, add back item cost as **inventory credit** (packaging is sunk). *Damaged / Lost* = Rs 0 credit. Add any **Claim Recovered (PKR)**.
- **Optional +WHT Credit** (filer-adjusted) toggle: adds back Income Tax WHT.
- **Final Net Profit** = Payout − Item Cost − Packaging + Return credits + Claims (+ Income Tax WHT if toggled).
- **Net Margin** = Profit ÷ Product Revenue. **ROI on Cost** = Profit ÷ (Item + Packaging cost).
- **Round-trip net** for a return = original sale payout + return leg payout − item cost − pkg + credit + claim.
- SKUs sold but **not in catalog** are costed at Rs 0 and flagged.

Catalog data-quality audit:
- Blank cost price, blank packaging cost.
- **Excel `+1` drag-fill**: consecutive rows whose cost increases by exactly Rs 1 (e.g. 310 → 311 → 312) are flagged.

---

## Design Tokens
Built on the "Organic" design system (`_ds/.../styles.css`), with type lightened for a modern look.

Colors:
- Ground `--color-bg` **#f5ead8**; surface `--color-surface` **#ebddc5**; card face `--color-neutral-100` **#f9f4ed**; text **#201e1d**
- Neutral ramp 200 **#eee7db**, 300 **#dcd3c4**, 400 **#c0b6a5**, 500 **#a19786**, 600 **#82796a**, 700 **#645c50** (muted text), 800 **#474238**, 900 **#2e2b25** (dark callout, toasts)
- Accent (terracotta, primary actions/selection) **#c67139**; 100 **#fff2eb**, 300 **#ffc6a5**, 600 **#b2622d** (hover), 700 **#8c491a** (accent text), 800 **#643312**
- Accent-2 (sage = profit/positive) **#7a8a5e**; 100 **#f0fae1** (fill), 200 **#e1eecc**, 300 **#ccdbb2** (border), 400 **#aebf92**, 700 **#56633f** (text), 800 **#3d472b**
- Loss / negative: text `oklch(0.5 0.16 27)` ≈ **#b03a2e**; fill `oklch(0.95 0.035 27)` ≈ **#fbe9e5**; border `oklch(0.86 0.07 27)` ≈ **#eebfb6**
- Warning (missing cost / audit): text `oklch(0.48 0.11 70)` ≈ **#8a5f14**; fill `oklch(0.95 0.06 88)` ≈ **#f8eccb**; border `oklch(0.86 0.1 85)` ≈ **#e5cf8c**; banner bg `oklch(0.96 0.05 88)`
- Divider: text color at 16% alpha; row rules: text at 7%

Typography:
- Body / UI / headings: **Figtree** (400/500/600). Base 14px / 1.5, letter-spacing −0.005em, `font-variant-numeric: tabular-nums` on the root.
- Headings: Figtree 600, letter-spacing −0.03em. Page title 30px, card title 22px, sub-card title 20px, onboarding hero clamp(30px, 4vw, 44px).
- KPI hero numbers: 34px / 500 / −0.035em.
- Labels: 12–13px / 500, muted (#645c50). Table headers 12px / 500.
- Mono (Seller SKU, Order #, Line ID, Statement #): **JetBrains Mono** 11–13px / 500.
- Brand wordmark only: **Caprasimo** 18px.

Radii: cards 28px (`--radius-lg`); inner panels 18–24px; buttons, inputs, tags, pills, seg controls 999px.
Spacing: page padding 28px desktop / 16px narrow; card padding 22×24 desktop / 18×16 narrow; grid gaps 16–20px.
Elevation: cards `box-shadow: 0 0 0 1px rgba(32,30,29,.06), 0 1px 2px rgba(32,30,29,.05)`; modal `--shadow-lg` (0 12px 32px rgba(46,43,37,.22)).
Icons: Lucide, stroke-width 2.75, 14–20px.
Focus: `outline: 2px solid #c67139; outline-offset: 2px`.

---

## Screens / Views

### Global shell
- **Sticky top bar** (blurred bg at 90% ground, bottom divider). Max-width 1440, centered.
  - Left: logo mark (two overlapping circles: 30px terracotta + 24px sage, multiply) + "Daraz Profit Studio" / "Weekly Statement & Per-Item SKU Profit Tracker" (12px muted).
  - Center: segmented pill nav on surface bg (4px padding). Tabs: `Weekly Profit` (badge = statement count), `Product Catalog` (badge = SKU count, amber when catalog warnings exist), `Returns & Penalties` (badge = returns + cancels, rose when > 0). Active tab = card-face bg + shadow.
  - Right: Storage pill. Local: "Local Session · **Sign In**". Cloud: sage pill with dark-sage "CLOUD" chip + email + sync icon. Opens the modal.
  - **Below 1000px** container width: brand + storage pill on row 1, tabs full-width on row 2 (horizontal scroll).
- **Toasts**: fixed bottom-right stack, dark (#2e2b25) pills, 24px status dot (sage = ok, amber = warn), auto-dismiss 4.2s, max 4.

### 1. Weekly Profit (primary)
1. **Upload + period bar** (flex-wrap): dashed dropzone "Upload Weekly Daraz Statement — .csv / .xlsx · auto-handles ; or , delimiters" (flex 1 1 280px); horizontally scrolling pills: "Combined · All N Weeks · Rs payout" + one per statement ("W47 · #1202419", "17 – 23 Nov", net payout, × remove). Selected pill: accent-100 bg + 1.5px accent border.
2. **Missing-catalog banner** (amber, only when sold SKUs aren't in the catalog): "N Sold SKUs Missing from Your Product Catalog" + one row per SKU: Seller SKU (mono) + name, Units Sold, Item Cost input, Pkg Cost input, Save → adds to catalog and recalculates.
3. **KPI strip** (`grid auto-fit minmax(250px,1fr)`, gap 16):
   - Daraz Net Payout (+ Buyer revenue / Net Daraz fees)
   - Item + Packaging Cost (+ Item cost / Packaging / Return inventory credit)
   - Final Net Profit: sage or rose card, margin chip, **+WHT Credit** switch (34×20 track)
   - ROI on Cost + tags: orders / delivered / returns / cancels
4. **Insights** (flex-wrap; left `flex: 7 1 540px`, right `flex: 5 1 380px`):
   - **Statement P&L**: header + "Export Excel (.xlsx)" primary button. Grid columns `1fr 112px 60px` (Category / Amount (PKR) / % of Rev). Rows: Product Revenue; Net Shipping; Platform Fees; Promo / Marketing; Taxes Withheld; Fulfillment / Cancellation Penalties; expandable **Store Overhead / Unlinked Fees** (chevron rotates 90°; nested list on ground bg); highlighted subtotal **Daraz Net Payout** (surface bg, "Matches bank payout" sage tag); Less: Total Item Cost; Less: Total Packaging Cost; Add: Resellable Return Credit & Claims (only if > 0); Optional: Income Tax WHT (Filer Credit) ("—" when off); **Final Net Profit** row (sage/rose fill, 22px radius).
   - Right stack: dark callout "X Returns & Y Cancel/Penalties in This View" + Review button (→ Returns view); **Loss-Making Delivered Items** card (count badge; up to 5 rows: SKU, name · order, Net Loss chip, Sold / Payout / Cost + Pkg; "+N more in Order-Item Detail" link) or sage empty state "Every delivered unit in this view made money."
5. **Reconciliation card**: seg control `By Product SKU | Order-Item Detail | By Order`; search "Filter SKU, order, product..."; in Order-Item Detail, chips `All · Sales · Returns · Canceled · Loss-Making` with counts (active chip = dark fill). Tables are horizontally scrollable div-grids, 10 rows per page with "Show all N".
   - SKU columns: Seller SKU + name·variation | Units (sage delivered pill, rose `-R n`, neutral `C n`) | Unit Cost+Pkg ("Missing" in amber) | Revenue | Payout | Item Cost | Pkg Cost | Net Profit | Profit/Unit | Margin. Sorted by profit desc.
   - Order-Item columns: chevron | Line ID / #Order · Week | SKU + name | Status badge | Price | Payout | Cost+Pkg | Net Profit. Expanded: "Raw Daraz ledger · Statement # · N entries", fee grid (`auto-fill minmax(240px,1fr)`, signed amounts colored), plus a one-line cost note.
   - By Order: chevron | #Order + weeks (e.g. "W46 → W47") | Items | status badges (e.g. "2× Sale") | Revenue | Payout | Cost+Pkg | Net Profit. Expanded: child line items.
   - Status badges: Sale (sage), Sale (Ret. Later) (amber), Return Leg (rose), Cancel / Penalty (neutral).

### Empty onboarding (no statements loaded)
Tag "First-time setup", H1 "Know your real profit on every Daraz order", lede. Two step cards (`auto-fit minmax(340px,1fr)`): 48px numbered circles (terracotta; turns sage when done). Step 1 "Upload Product Cost Catalog Once" → dashed dropzone or done state "Catalog saved · 16 SKUs". Step 2 "Drop Weekly Daraz Statement CSV" (50% opacity until step 1 done). Rules panel "How the numbers are counted": Per-item COGS; VAT included, counted once; Rs 0 COGS on canceled items. Ghost button "Skip and load sample data".

### 2. Product Catalog
- Header card: title, "N SKUs · item and packaging costs drive every profit figure", buttons Sample Template CSV / Export Catalog CSV / **Add SKU** (primary). Dropzone "Upload Product Sheet (.xlsx, .xls or .csv)". Import mode seg **Merge | Replace** with hint text. Add SKU inline form (7 fields) with Cancel / Save SKU.
- Audit strip: Bulk packaging fill "Fill Rs [40] on N SKUs missing packaging" + Apply; Warning banner (amber, or sage when clean) "N SKUs need attention" + bullet lines + **Warnings Only** switch.
- Inline-editable table (grid `1.3fr 120px 2fr 120px 104px 104px 104px 36px 36px`): Seller SKU (mono), Shop SKU (mono), Product Name, Variation, Cost Price, Packaging, List Price, warning indicator (amber ⚠ with tooltip / sage ✓), delete. Cells are borderless pill inputs; hover shows divider border; focus shows accent border. Warning cells get amber fill.

### 3. Returns & Penalties
- Header + stat pills: Return legs, Round-trip net, Recovered, Penalties.
- **Customer Returns & Inventory Recovery**: card grid (`auto-fill minmax(560px,1fr)`). Each card: Order # (mono), "Stmt #… · W47" tag, sage link chip "Matched Delivery in #1195872 · W46" (jumps to Weekly → that week → Order-Item Detail filtered and expanded on that line), product + SKU · Line ID, reason tag. Four stat tiles: Return Payout, Item + Sunk Pkg, This Statement, Full Round-Trip Net (sage/rose fill). Controls: seg `Damaged / Lost (Rs 0 credit) | Resellable (+Rs X credit)`, Claim Recovered (PKR) input, Notes input. All recalc live.
- **Cancellation & Penalty-Only Legs** table: Order / Line | Product | Statement | Ledger Entry | Penalty | Net Impact; header chip with total penalties.

### Storage & Cloud Sync modal
Backdrop neutral-900 at 50%; dialog 480px max, 26px padding, radius ~32px. Title "Storage & Cloud Sync" + close. Status row (icon + "Local Session — N statements · N SKUs stored in this browser" or "Cloud · Supabase"). Signed out: seg Sign In | Sign Up, Email, Password (+ Confirm on sign up), full-width primary CTA, note "Secured by Supabase Auth…". Signed in: sage banner "Sync Local to Cloud" + "Sync now" (then the "All local data synced" state), "Signed in as …" + Sign out. Footer: "Clear Local Data" with rose outline Clear button (wipes everything → onboarding).

---

## Interactions & Behavior
- Selecting a week pill filters every metric/table; removing a statement drops it (if all removed → onboarding).
- Upload statement (prototype): restores a removed week or toasts "duplicate skipped". Real implementation: parse CSV/XLSX, auto-detect `;` vs `,`, dedupe by statement number.
- Missing SKU Save, catalog edits, return mode/claim changes and the WHT toggle all recalculate immediately.
- Switch knob transition `left 0.15s`; chevrons rotate 90° over 0.15s.
- Hover: rows get text-4% tint; dropzones get accent border + accent-100 fill; remove/delete icons get a rose tint.
- Responsive: fluid grids with `auto-fit`/flex-wrap; tables scroll horizontally; narrow mode under 1000px container width.

## State Management
`view`, `loaded`, `catalog[] {sku, shop, name, variation, cost, pkg, list}`, `statements[]` (removed ids), `week ('all'|id)`, `wht`, `ohOpen`, `tab ('sku'|'item'|'order')`, `search`, `chip`, `expanded{}`, `showAll`, `missingDraft{sku:{cost,pkg}}`, `ret{legId:{mode:'damaged'|'resell', claim, notes}}`, `modal`, `authTab`, `email/pw/pw2`, `cloud (email|null)`, `synced`, `toasts[]`, `mode ('merge'|'replace')`, `addOpen`, `draft`, `warnOnly`, `bulkPkg`.
Persist catalog, statements and return decisions to localStorage (local session) or Supabase tables when signed in; "Sync Local to Cloud" migrates them.

## Assets
No images. Icons are Lucide (upload, x, search, chevron-right, download, plus, alert-triangle, cloud, hard-drive, check, trash-2, rotate-ccw, refresh-cw, file-spreadsheet, link). Fonts: Figtree, Caprasimo, JetBrains Mono (Google Fonts).

## Files
- `ProfitStudio.dc.html` — full interactive prototype (template + logic + sample data generator).
- `Profit Studio Frames.dc.html` — canvas of desktop (1440) and mobile (390) frames for every view/state.
- `support.js` — runtime needed to open the `.dc.html` files in a browser.
- `_ds/organic-…/styles.css` — design-system tokens and component classes (`.btn`, `.tag`, `.seg`, `.input`, `.dialog`…).
