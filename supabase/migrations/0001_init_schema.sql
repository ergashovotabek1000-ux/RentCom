-- Rentcom bazasining boshlang'ich sxemasi (jonli bazadan qayta tiklangan, tekshirish va takrorlash uchun).
-- Bizneslar: har bir mijoz biznesi, uning boti, sayti va mahsulotlari
create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  btype text not null default 'kafe',
  edit_key_hash text not null,
  model text not null default 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
  system_prompt text not null default '',
  qa jsonb not null default '[]',
  site jsonb not null default '{}',
  products jsonb not null default '[]',
  tg_token text,
  tg_username text,
  ollama_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Suhbatlar: har bir suhbat siqilgan holda bayt (bytea) ko'rinishida saqlanadi
create table public.conversations (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  session_id text not null,
  channel text not null default 'web',
  algo text not null,
  raw_bytes integer not null,
  comp_bytes integer not null,
  data bytea not null,
  created_at timestamptz not null default now()
);
create index on public.conversations (business_id, created_at desc);
-- Buyurtmalar: Telegram do'kon yoki saytdan tushgan buyurtmalar
create table public.orders (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  channel text not null default 'telegram',
  customer text,
  items jsonb not null default '[]',
  total numeric,
  created_at timestamptz not null default now()
);
create index on public.orders (business_id, created_at desc);
-- Qator darajasidagi himoya (RLS) yoqiladi
alter table public.businesses enable row level security;
alter table public.conversations enable row level security;
alter table public.orders enable row level security;
-- Siyosatlar yo'q: jadvallarni faqat Edge Function (service role) o'qiydi va yozadi.
