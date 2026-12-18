-- Rentcom 0003: admin panel, shifrlangan sozlamalar va model API kalitlari
-- Barcha yangi jadvallar faqat Edge Function (service role) orqali o'qiladi:
-- RLS yoqilgan, siyosat yo'q, anon va authenticated rollardan huquqlar olib tashlangan.

-- Admin kirishi: bitta qator. Parol PBKDF2 xeshi, bir martalik sozlash tokenining faqat xeshi.
create table if not exists public.admin_auth (
  id int primary key default 1 check (id = 1),
  pass_hash text,
  setup_hash text,
  setup_expires timestamptz,
  updated_at timestamptz not null default now()
);

-- Admin sessiyalari: tokenning o'zi emas, faqat SHA-256 xeshi saqlanadi
create table if not exists public.admin_sessions (
  token_hash text primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists admin_sessions_expires on public.admin_sessions (expires_at);

-- Platforma sozlamalari: value — oddiy (maxfiy bo'lmagan) qismi,
-- secret — AES-GCM bilan shifrlangan kalitlar (iv + shifrlangan matn), brauzerga hech qachon qaytmaydi
create table if not exists public.settings (
  key text primary key check (key ~ '^[a-z_]{2,32}$'),
  value jsonb not null default '{}'::jsonb,
  secret bytea,
  updated_at timestamptz not null default now()
);

-- Biznes egalari yaratadigan model API kalitlari (rk_...). Kalit bir marta ko'rsatiladi, bazada xeshi.
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  key_hash text not null unique,
  prefix text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  requests bigint not null default 0,
  tokens bigint not null default 0,
  revoked boolean not null default false
);
create index if not exists api_keys_business on public.api_keys (business_id);

-- Admin biznesni vaqtincha to'xtatishi uchun
alter table public.businesses add column if not exists disabled boolean not null default false;

-- API kalit ishlatilganini atomar yozish (bir vaqtdagi so'rovlarda hisob yo'qolmasin)
create or replace function public.bump_api_key(p_id uuid, p_tokens int)
returns void language sql security invoker set search_path = public as $$
  update public.api_keys
     set requests = requests + 1,
         tokens = tokens + greatest(coalesce(p_tokens, 0), 0),
         last_used_at = now()
   where id = p_id;
$$;

alter table public.admin_auth enable row level security;
alter table public.admin_sessions enable row level security;
alter table public.settings enable row level security;
alter table public.api_keys enable row level security;
revoke all on public.admin_auth, public.admin_sessions, public.settings, public.api_keys from anon, authenticated;
revoke execute on function public.bump_api_key(uuid, int) from public, anon, authenticated;
