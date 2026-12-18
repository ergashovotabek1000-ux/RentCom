-- 0002 mustahkamlash (ECC database-reviewer tavsiyalari). Qayta ishga tushirish xavfsiz, ma'lumot yo'qolmaydi.
-- 1) Bu jadvallarni faqat Edge Function (service_role) o'qiydi va yozadi.
revoke all on table public.businesses, public.conversations, public.orders from anon, authenticated;
do $$ begin
  execute (select coalesce(string_agg(format('revoke all on sequence %I.%I from anon, authenticated', sequence_schema, sequence_name), '; '), 'select 1')
           from information_schema.sequences where sequence_schema = 'public');
end $$;

-- 2) updated_at ustunini baza o'zi yangilaydi
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists businesses_set_updated_at on public.businesses;
create trigger businesses_set_updated_at before update on public.businesses
  for each row execute function public.set_updated_at();

-- 3) Har bir (biznes, sessiya) uchun bitta nusxa: API upsert qila oladi
create unique index if not exists conversations_business_session_key
  on public.conversations (business_id, session_id);

-- 4) Ma'lumot tekshiruvlari (avval NOT VALID, keyin imkon qadar tasdiqlanadi)
do $$
declare c record;
begin
  for c in select * from (values
    ('conversations','conversations_algo_chk',    $c$check (algo in ('brotli','zstd','gzip','none'))$c$),
    ('conversations','conversations_channel_chk', $c$check (channel in ('web','sayt','panel-test','telegram'))$c$),
    ('conversations','conversations_session_chk', $c$check (char_length(session_id) between 1 and 64)$c$),
    ('conversations','conversations_size_chk',    $c$check (octet_length(data) <= 1048576 and comp_bytes = octet_length(data) and raw_bytes >= 0)$c$),
    ('businesses','businesses_slug_chk',          $c$check (slug ~ '^[a-z0-9-]{3,40}$')$c$),
    ('businesses','businesses_name_chk',          $c$check (char_length(name) between 1 and 80)$c$),
    ('businesses','businesses_btype_chk',         $c$check (btype in ('kafe','salon','dokon','xizmat','talim'))$c$),
    ('businesses','businesses_prompt_chk',        $c$check (char_length(system_prompt) <= 20000)$c$),
    ('businesses','businesses_json_chk',          $c$check (jsonb_typeof(qa)='array' and jsonb_typeof(products)='array' and jsonb_typeof(site)='object' and pg_column_size(qa) <= 204800 and pg_column_size(products) <= 204800 and pg_column_size(site) <= 204800)$c$),
    ('businesses','businesses_ollama_chk',        $c$check (ollama_url is null or ollama_url ~ '^https?://')$c$),
    ('businesses','businesses_tg_chk',            $c$check (tg_token is null or tg_token ~ '^[0-9]{5,}:[A-Za-z0-9_-]{30,}$')$c$),
    ('orders','orders_channel_chk',               $c$check (channel in ('telegram','web'))$c$),
    ('orders','orders_items_chk',                 $c$check (jsonb_typeof(items)='array')$c$),
    ('orders','orders_total_chk',                 $c$check (total is null or total >= 0)$c$),
    ('orders','orders_customer_chk',              $c$check (customer is null or char_length(customer) <= 200)$c$)
  ) as t(tbl, name, def) loop
    if not exists (select 1 from pg_constraint where conname = c.name) then
      execute format('alter table public.%I add constraint %I %s not valid', c.tbl, c.name, c.def);
    end if;
    begin
      execute format('alter table public.%I validate constraint %I', c.tbl, c.name);
    exception when check_violation then
      raise notice 'cheklov % NOT VALID holatida qoldi (eski qatorlar unga mos emas)', c.name;
    end;
  end loop;
end $$;

-- 5) Panel uchun jami ko'rsatkichlar (har bir qatorni yuklamasdan)
create or replace function public.conversation_stats(p_business uuid)
returns table (total bigint, raw_bytes bigint, comp_bytes bigint)
language sql stable set search_path = '' as $$
  select count(*), coalesce(sum(c.raw_bytes),0), coalesce(sum(c.comp_bytes),0)
  from public.conversations c where c.business_id = p_business
$$;
revoke all on function public.conversation_stats(uuid) from public, anon, authenticated;
grant execute on function public.conversation_stats(uuid) to service_role;
