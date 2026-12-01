# Daraz Profit Studio

A dynamic weekly profit & order-item reconciliation web app for Daraz sellers. Upload your Product Cost Sheet **once** (with Item Cost & Packaging Cost per SKU), then drop any weekly Daraz Statement CSV every week to calculate exact profit per item, per SKU, and per order.

## Key Features

- **Upload Product Sheet Once**: Supports Excel (`.xlsx`, `.xls`) and CSV — auto-detects Daraz native headers (`SellerSKU`, `Shop SKU`, `*Product Name(English)`, `Variations Combo`, `Cost Price`, `Packaging Cost`, `*Price`) and custom sheets. Includes inline editing, bulk packaging fill, and a data-quality audit (flags blank costs and Excel `+1` drag-fill mistakes).
- **Dynamic Weekly Statement Engine**: Works for *any* weekly Daraz statement CSV — auto-detects `;`, `,`, or tab delimiters, handles UTF-8 BOM & quoted commas, groups by `Order Line ID` (1 unit = 1 product item), and handles future/unknown fee names dynamically.
- **Exact Daraz Accounting Rules**:
  - Item Cost & Packaging Cost applied strictly **per delivered product item**, never per order.
  - VAT is already inside `Amount(Include Tax)` — never double-counted.
  - Canceled / penalty-only items (`revenue == 0`) are charged `Rs 0` Item Cost and `Rs 0` Packaging Cost.
  - Retroactive `Order Status = Returned` tags on delivery statements are handled by transaction leg (`revenue > 0` vs `revenue < 0`).
  - Dedicated **Returns & Penalties** view to mark returned items as **Resellable** (credits back Item Cost while keeping outbound packaging sunk) or **Damaged / Lost**, record Daraz claims recovered, and view cross-statement round-trip impact.
- **Hybrid Local + Supabase Cloud Sync**:
  - Works immediately in **Local Browser Session** (`localStorage`) with zero sign-in or backend setup required.
  - Optional **Supabase Auth + Postgres Cloud Sync** with Row Level Security (RLS) and 1-click migration from Local Session to Cloud.
- **Multi-Sheet Excel Export (`.xlsx`)**: Export P&L Summary, By Product SKU, Order-Item Detail, and By Order sheets in one click.

## Quick Start (Local Session Mode)

```bash
npm install
npm run dev
```

Open the local URL shown by Vite (default `http://localhost:5173`). You can immediately upload your Product Sheet and weekly Daraz Statement CSVs.

## Optional: Enable Supabase Sign-In & Cloud Sync

1. Create a free project at [supabase.com](https://supabase.com).
2. In your Supabase Dashboard, open **SQL Editor** and run the contents of [`supabase/schema.sql`](supabase/schema.sql).
3. Copy `.env.example` to `.env` and fill in your project credentials:
   ```bash
   cp .env.example .env
   ```
   ```env
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_ANON_KEY=your-public-anon-key
   ```
4. Restart `npm run dev` and click **Local Session · Sign In** in the top-right navbar.

## Scripts

- `npm run dev` — Start Vite development server
- `npm run test` — Run Vitest accounting engine unit tests
- `npm run build` — Type-check (`tsc --noEmit`) and build production bundle
- `npm run preview` — Preview production build locally
