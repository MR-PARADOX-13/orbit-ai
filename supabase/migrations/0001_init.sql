-- ORBIT AI — Supabase schema (free tier; run in Supabase SQL editor or CLI).
-- All user-owned data is protected by Row Level Security: users may only read
-- and modify rows tied to their own auth.uid().

create table if not exists shopping_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists wishlist_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  product jsonb not null,                     -- validated Product record
  target_price text,
  added_at timestamptz not null default now(),
  unique (user_id, product ->> 'id')
);

create table if not exists saved_comparisons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  product_ids text[] not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists price_observations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  product_id text not null,                   -- Product.id, appended history
  observed_at timestamptz not null default now(),
  price text,
  veracity text not null check (veracity in ('verified','unverified','unavailable')),
  source_url text
);
create index if not exists price_observations_product_idx
  on price_observations (user_id, product_id, observed_at);

alter table shopping_preferences enable row level security;
alter table wishlist_items        enable row level security;
alter table saved_comparisons     enable row level security;
alter table price_observations    enable row level security;

-- Owner-only RLS: identical policy per table (own rows, read + write).
do $$
declare t text;
begin
  foreach t in array array[
    'shopping_preferences','wishlist_items','saved_comparisons','price_observations'
  ] loop
    execute format('create policy %I on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_owner_all', t);
  end loop;
end $$;
