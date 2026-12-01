-- =============================================================================
-- Daraz Profit Studio — Supabase PostgreSQL Schema (with Row-Level Security)
-- Run this once in your Supabase Dashboard -> SQL Editor
-- =============================================================================

-- 1. Product Catalog (uploaded once per seller, editable anytime)
create table if not exists public.product_skus (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  seller_sku text not null,
  shop_sku text not null default '',
  product_name text not null default '',
  variation_combo text not null default '',
  cost_price numeric(12, 2) not null default 0,
  packaging_cost numeric(12, 2) not null default 0,
  list_price numeric(12, 2) not null default 0,
  status text not null default 'active',
  updated_at timestamptz not null default now(),
  unique (user_id, seller_sku)
);

-- 2. Weekly Daraz Statements (stores parsed statement metadata + line ledger JSONB)
create table if not exists public.statement_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  statement_number text not null,
  statement_period text not null default '',
  file_name text not null default '',
  row_count integer not null default 0,
  overhead_amount numeric(12, 2) not null default 0,
  lines_json jsonb not null default '[]'::jsonb,
  imported_at timestamptz not null default now(),
  unique (user_id, statement_number)
);

-- 3. Return Dispositions (per Order Line ID: 'resellable' vs 'damaged' + claim recovered)
create table if not exists public.return_dispositions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  order_line_id text not null,
  disposition text not null check (disposition in ('resellable', 'damaged')) default 'damaged',
  claim_recovered numeric(12, 2) not null default 0,
  notes text not null default '',
  updated_at timestamptz not null default now(),
  unique (user_id, order_line_id)
);

-- Indexes for fast per-user queries
create index if not exists idx_product_skus_user on public.product_skus(user_id);
create index if not exists idx_statement_imports_user on public.statement_imports(user_id);
create index if not exists idx_return_dispositions_user on public.return_dispositions(user_id);

-- Enable Row-Level Security (RLS) so each seller only sees their own store data
alter table public.product_skus enable row level security;
alter table public.statement_imports enable row level security;
alter table public.return_dispositions enable row level security;

-- RLS Policies: product_skus
create policy "Users manage own product_skus"
  on public.product_skus
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- RLS Policies: statement_imports
create policy "Users manage own statement_imports"
  on public.statement_imports
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- RLS Policies: return_dispositions
create policy "Users manage own return_dispositions"
  on public.return_dispositions
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
