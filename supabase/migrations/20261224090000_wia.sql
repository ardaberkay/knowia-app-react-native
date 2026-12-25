-- Wia: kart hakkı, kullanım kaydı ve sunucu fonksiyonunun (functions/wia)
-- kullandığı RPC'ler. Yeni tablo ve fonksiyonlar ekler; var olan tablolardan
-- yalnızca chapters'a boş bir "name" (bölüm adı) sütunu gelir, veri değişmez. SQL editöründe tek seferde çalıştır. Tekrar çalıştırılabilir.
--
-- Başlangıçta kapalı (mode = 'off'): uygulamada Wia sekmesi görünmez.
--   Sadece kendin dene:
--     update public.wia_settings set mode = 'testers', testers = array['<kullanıcı id>']::uuid[];
--   Herkese aç:   update public.wia_settings set mode = 'on';
--   Hemen kapat:  update public.wia_settings set mode = 'off';
--   Bilgi kartlarını Terra yazsın:  update public.wia_settings set model_strong = 'gpt-6.1-terra';
--   Deneme (OpenRouter anahtarıyla): update public.wia_settings set model_fast = 'openai/gpt-6-luna', model_strong = 'openai/gpt-6-luna';
--
-- Kart hakkı kuralları:
--   Ücretsiz kullanıcı: tek seferlik free_cards kart.
--   Abone: her hafta weekly_cards kart (pazartesi 00:00 UTC), artan devretmez.
--   Ek kart paketi: süresi dolmaz, haftalık hak bitince kullanılır.
--   Harcama sırası: haftalık → ücretsiz → paket.

begin;

-- Bölüm adı. Boşsa uygulama "Bölüm 3" gibi numarayı gösterir.
alter table public.chapters
  add column if not exists name text check (char_length(name) <= 60);

-- ─────────────────────────────────────────────────────────────
-- Ayarlar (tek satır). Uygulama okuyamaz; panelden değiştirilir.
-- ─────────────────────────────────────────────────────────────
create table if not exists public.wia_settings (
  id boolean primary key default true check (id),
  mode text not null default 'off' check (mode in ('off', 'testers', 'on')),
  testers uuid[] not null default '{}',
  free_cards integer not null default 30 check (free_cards >= 0),
  weekly_cards integer not null default 150 check (weekly_cards >= 0),
  max_cards_per_request integer not null default 50 check (max_cards_per_request between 1 and 50),
  free_official_chapters integer not null default 3 check (free_official_chapters >= 0),
  daily_messages_free integer not null default 10, -- günde kart üretmeyen mesaj, ücretsiz
  daily_messages_plus integer not null default 20, -- aynısı, abone
  daily_fills integer not null default 200,     -- günde "Doldur" isteği
  per_minute integer not null default 8,        -- dakikada istek
  daily_cost_usd numeric not null default 3,    -- bütün kullanıcıların günlük toplam harcaması
  model_fast text not null default 'gpt-6-luna',    -- sohbet, dil kartları, "Doldur"
  model_strong text not null default 'gpt-6-luna'   -- bilgi kartları
);
insert into public.wia_settings (id) values (true) on conflict (id) do nothing;

-- ─────────────────────────────────────────────────────────────
-- Abonelik ve ek kart paketleri. Sadece mağaza bildirimleri (service role) yazar.
-- ─────────────────────────────────────────────────────────────
create table if not exists public.wia_subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null check (plan in ('monthly', 'yearly')),
  store text not null check (store in ('app_store', 'play_store', 'manual')),
  store_id text unique,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.wia_packs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  cards integer not null check (cards > 0),
  store text not null check (store in ('app_store', 'play_store', 'manual')),
  store_id text unique,
  created_at timestamptz not null default now()
);
create index if not exists wia_packs_user_idx on public.wia_packs (user_id);

-- ─────────────────────────────────────────────────────────────
-- Kullanım kaydı: bir satır = bir istek. Mesaj metni SAKLANMAZ.
-- Hesap silinince satır kalır (toplam harcama için), kullanıcı bilgisi silinir.
-- ─────────────────────────────────────────────────────────────
create table if not exists public.wia_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('chat', 'fill', 'retry')),
  status text not null default 'open' check (status in ('open', 'done', 'failed')),
  parent_id uuid references public.wia_requests (id) on delete set null, -- retry: ilk "Doldur"
  cards_free integer not null default 0,
  cards_weekly integer not null default 0,
  cards_pack integer not null default 0,
  model text,
  input_tokens integer not null default 0,
  cached_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists wia_requests_user_created_idx on public.wia_requests (user_id, created_at desc);
create index if not exists wia_requests_created_idx on public.wia_requests (created_at);
-- "Yeniden dene" kart başına bir kez
create unique index if not exists wia_requests_one_retry_idx
  on public.wia_requests (parent_id) where kind = 'retry' and status <> 'failed';

-- ─────────────────────────────────────────────────────────────
-- Karşılama ekranındaki örnek istekler: kartları önceden hazırlanmış ve
-- kontrol edilmiş, dokununca hak düşmez.
--   deck:  { name, to_name, description, category, front_lang, back_lang }
--   cards: [{ question, answer, example, note }]
-- ─────────────────────────────────────────────────────────────
create table if not exists public.wia_examples (
  id uuid primary key default gen_random_uuid(),
  app_language text not null,
  position integer not null default 1,
  title text not null,
  reply text not null,
  icon text not null default 'sparkle',
  deck jsonb not null,
  cards jsonb not null check (jsonb_typeof(cards) = 'array'),
  active boolean not null default true
);
create index if not exists wia_examples_language_idx on public.wia_examples (app_language, position);

alter table public.wia_settings enable row level security;
alter table public.wia_subscriptions enable row level security;
alter table public.wia_packs enable row level security;
alter table public.wia_requests enable row level security;
alter table public.wia_examples enable row level security;

revoke all on table public.wia_settings, public.wia_subscriptions, public.wia_packs,
  public.wia_requests, public.wia_examples from anon, authenticated;
grant all on table public.wia_settings, public.wia_subscriptions, public.wia_packs,
  public.wia_requests, public.wia_examples to service_role;

drop policy if exists wia_examples_select on public.wia_examples;
create policy wia_examples_select on public.wia_examples for select to authenticated using (active);
grant select on table public.wia_examples to authenticated;

-- ─────────────────────────────────────────────────────────────
-- Bir kullanıcının kalan hakkı. Sadece sunucu içinden çağrılır.
-- ─────────────────────────────────────────────────────────────
create or replace function public._wia_allowance(p_user uuid)
returns table (enabled boolean, is_plus boolean, free_left integer, weekly_left integer, pack_left integer, renews_at timestamptz)
language sql
stable
security definer
set search_path to 'public'
as $$
  with s as (select * from wia_settings limit 1),
  w as (select date_trunc('week', now() at time zone 'utc') at time zone 'utc' as start_at),
  sub as (select exists (select 1 from wia_subscriptions where user_id = p_user and expires_at > now()) as active),
  used as (
    select coalesce(sum(r.cards_free), 0)::int as free_used,
           coalesce(sum(r.cards_weekly) filter (where r.created_at >= w.start_at), 0)::int as weekly_used,
           coalesce(sum(r.cards_pack), 0)::int as pack_used
    from w left join wia_requests r on r.user_id = p_user
  )
  select s.mode = 'on' or (s.mode = 'testers' and p_user = any(s.testers)),
         sub.active,
         greatest(s.free_cards - used.free_used, 0),
         case when sub.active then greatest(s.weekly_cards - used.weekly_used, 0) else 0 end,
         greatest((select coalesce(sum(cards), 0)::int from wia_packs where user_id = p_user) - used.pack_used, 0),
         w.start_at + interval '7 days'
  from s, w, sub, used
$$;

-- Uygulamanın okuduğu durum: sekme açık mı, kaç kart kaldı, abone mi.
create or replace function public.wia_status()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
    'enabled', a.enabled,
    'is_plus', a.is_plus,
    'cards_left', a.free_left + a.weekly_left + a.pack_left,
    'free_cards', s.free_cards,
    'weekly_cards', s.weekly_cards,
    'max_cards', s.max_cards_per_request,
    'renews_at', a.renews_at
  )
  from public._wia_allowance(auth.uid()) a, wia_settings s
  where auth.uid() is not null
$$;

-- ─────────────────────────────────────────────────────────────
-- İstek başlangıcı: sınırları kontrol eder ve kaydı açar. Kullanıcı başına
-- aynı anda tek istek (çift dokunma ya da iki telefon hakkı iki kez harcamaz).
-- Hata: off | busy | too_fast | paused | daily_limit | no_cards | no_retry
-- ─────────────────────────────────────────────────────────────
create or replace function public.wia_begin(p_user uuid, p_kind text, p_parent uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s wia_settings%rowtype;
  a record;
  v_left integer;
  v_day timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  v_talk integer; v_talked integer; v_tried integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('wia:' || p_user::text, 0));
  select * into s from wia_settings limit 1;
  select * into a from _wia_allowance(p_user);
  v_left := a.free_left + a.weekly_left + a.pack_left;

  if not a.enabled then return jsonb_build_object('error', 'off'); end if;

  -- yarım kalan istek 3 dakika sonra kilitlemez
  if exists (select 1 from wia_requests where user_id = p_user and status = 'open' and created_at > now() - interval '3 minutes') then
    return jsonb_build_object('error', 'busy');
  end if;
  if (select count(*) from wia_requests where user_id = p_user and created_at > now() - interval '1 minute') >= s.per_minute then
    return jsonb_build_object('error', 'too_fast');
  end if;
  if (select coalesce(sum(cost_usd), 0) from wia_requests where created_at >= v_day) >= s.daily_cost_usd then
    return jsonb_build_object('error', 'paused');
  end if;

  if p_kind = 'retry' then
    if not exists (select 1 from wia_requests where id = p_parent and user_id = p_user and kind = 'fill' and status = 'done'
                   and cards_free + cards_weekly + cards_pack > 0)
       or exists (select 1 from wia_requests where parent_id = p_parent and kind = 'retry' and status <> 'failed') then
      return jsonb_build_object('error', 'no_retry');
    end if;
  elsif v_left <= 0 then
    return jsonb_build_object('error', 'no_cards', 'is_plus', a.is_plus);
  end if;

  -- Sohbet sınırı kart isteyeni durdurmaz: v_talk_left 0 olunca kartsız cevap
  -- verilmez, kart hazırlanır. Üç katına ulaşan gün için tamamen kapanır.
  if p_kind = 'chat' then
    v_talk := case when a.is_plus then s.daily_messages_plus else s.daily_messages_free end;
    select count(*) filter (where status = 'done'), count(*) into v_talked, v_tried
    from wia_requests
    where user_id = p_user and kind = 'chat' and created_at >= v_day
      and cards_free + cards_weekly + cards_pack = 0;
    if v_tried >= v_talk * 3 then
      return jsonb_build_object('error', 'daily_limit');
    end if;
  end if;
  if p_kind <> 'chat' and (
    select count(*) from wia_requests where user_id = p_user and kind <> 'chat' and created_at >= v_day
  ) >= s.daily_fills then
    return jsonb_build_object('error', 'daily_limit');
  end if;

  insert into wia_requests (user_id, kind, parent_id)
  values (p_user, p_kind, case when p_kind = 'retry' then p_parent end)
  returning id into v_id;

  return jsonb_build_object(
    'request_id', v_id,
    'cards_left', v_left,
    'is_plus', a.is_plus,
    'max_cards', s.max_cards_per_request,
    'talk_left', greatest(v_talk - v_talked, 0),
    'free_official_chapters', s.free_official_chapters,
    'model_fast', s.model_fast,
    'model_strong', s.model_strong
  );
end;
$$;

-- İstek sonu: kullanılan kartları haktan düşer (haftalık → ücretsiz → paket).
-- p_status 'failed' ise hak düşmez, sadece harcama yazılır.
create or replace function public.wia_finish(
  p_request uuid, p_status text, p_cards integer default 0, p_model text default null,
  p_input integer default 0, p_cached integer default 0, p_output integer default 0, p_cost numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user uuid;
  a record;
  v_need integer := case when p_status = 'done' then greatest(coalesce(p_cards, 0), 0) else 0 end;
  v_weekly integer; v_free integer; v_pack integer;
begin
  select user_id into v_user from wia_requests where id = p_request and status = 'open';
  if v_user is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('wia:' || v_user::text, 0));

  select * into a from _wia_allowance(v_user);
  v_weekly := least(v_need, a.weekly_left);
  v_free := least(v_need - v_weekly, a.free_left);
  v_pack := least(v_need - v_weekly - v_free, a.pack_left);

  update wia_requests
     set status = case when p_status = 'done' then 'done' else 'failed' end,
         cards_weekly = v_weekly, cards_free = v_free, cards_pack = v_pack,
         model = p_model, input_tokens = coalesce(p_input, 0), cached_tokens = coalesce(p_cached, 0),
         output_tokens = coalesce(p_output, 0), cost_usd = coalesce(p_cost, 0), finished_at = now()
   where id = p_request and status = 'open';

  return jsonb_build_object('cards_left', a.weekly_left + a.free_left + a.pack_left - v_weekly - v_free - v_pack);
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- Wia'nın önerebileceği hazır desteler: arka yüzü kullanıcının dilinde olanlar
-- ve dil bilgisi olmayanlar. chapters = bölüm sırasına göre kart sayıları.
-- ─────────────────────────────────────────────────────────────
create or replace function public.wia_official_decks(p_language text)
returns table (id uuid, name text, to_name text, front_lang text, back_lang text, card_count integer, chapters integer[], category integer)
language sql
stable
security definer
set search_path to 'public'
as $$
  select d.id, d.name, d.to_name, l.front_lang, coalesce(l.back_lang, l.front_lang), d.card_count::int,
         coalesce((
           select array_agg((select count(*)::int from cards c where c.chapter_id = ch.id) order by ch.ordinal, ch.created_at)
           from chapters ch where ch.deck_id = d.id
         ), '{}'),
         (select c.sort_order::int from categories c where c.id = d.category_id)
  from decks d
  left join lateral (
    select max(lg.language_code) filter (where dl.side = 'front') as front_lang,
           max(lg.language_code) filter (where dl.side = 'back') as back_lang
    from decks_languages dl join languages lg on lg.id = dl.language_id
    where dl.deck_id = d.id
  ) l on true
  where d.is_admin_created and d.card_count > 0
    and (coalesce(l.back_lang, l.front_lang) is null
         or lower(split_part(coalesce(l.back_lang, l.front_lang), '-', 1)) = lower(split_part(p_language, '-', 1)))
  order by d.name, d.id
$$;

-- ─────────────────────────────────────────────────────────────
-- Önizlemeden kaydetme: deste (gerekirse), bölümler ve kartlar tek
-- transaction'da. Hata olursa hiçbir şey yazılmaz.
-- SECURITY INVOKER: kullanıcının kendi RLS'iyle yazar.
--   p_deck_id null → yeni deste; dolu → kartlar o desteye eklenir.
--   p_chapters: [[kart, ...], ...]; p_make_chapters false ise kartlar bölümsüz.
--   p_chapter_names: aynı sırayla bölüm adları (boş olabilir).
-- ─────────────────────────────────────────────────────────────
create or replace function public.wia_save_cards(
  p_deck_id uuid, p_chapters jsonb, p_make_chapters boolean default false,
  p_name text default null, p_to_name text default null, p_description text default null,
  p_category_id uuid default null, p_language_ids uuid[] default null, p_chapter_names text[] default null
)
returns uuid
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_deck uuid := p_deck_id;
  v_chapter uuid;
  v_ordinal integer;
  v_group jsonb;
  v_index integer;
  v_at timestamptz := now();
  v_total integer := 0;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if jsonb_typeof(p_chapters) is distinct from 'array' then raise exception 'cards required' using errcode = '22023'; end if;

  select coalesce(sum(jsonb_array_length(g)), 0) into v_total from jsonb_array_elements(p_chapters) g;
  if v_total = 0 or v_total > 200 then raise exception 'bad card count' using errcode = '22023'; end if;

  if v_deck is null then
    v_deck := save_deck(null, left(p_name, 70), left(p_to_name, 70), left(p_description, 300), p_category_id, p_language_ids);
  elsif not exists (select 1 from decks where id = v_deck and user_id = auth.uid()) then
    raise exception 'deck not found' using errcode = 'P0002';
  end if;

  select coalesce(max(ordinal), 0) into v_ordinal from chapters where deck_id = v_deck;

  for v_group, v_index in select g, n from jsonb_array_elements(p_chapters) with ordinality as x(g, n) loop
    continue when jsonb_array_length(v_group) = 0;
    v_chapter := null;
    if p_make_chapters then
      v_ordinal := v_ordinal + 1;
      insert into chapters (deck_id, ordinal, name)
      values (v_deck, v_ordinal, nullif(left(btrim(p_chapter_names[v_index]), 60), ''))
      returning id into v_chapter;
    end if;
    -- created_at kart sırasını korur (liste bu sırayla gösterir)
    insert into cards (deck_id, chapter_id, question, answer, example, note, created_at)
    select v_deck, v_chapter,
           left(btrim(c.value ->> 'question'), 400), left(btrim(c.value ->> 'answer'), 300),
           nullif(left(btrim(coalesce(c.value ->> 'example', '')), 200), ''),
           nullif(left(btrim(coalesce(c.value ->> 'note', '')), 200), ''),
           v_at + (c.ord * interval '1 millisecond')
    from jsonb_array_elements(v_group) with ordinality as c(value, ord)
    where btrim(coalesce(c.value ->> 'question', '')) <> '' and btrim(coalesce(c.value ->> 'answer', '')) <> '';
    v_at := v_at + interval '1 second';
  end loop;

  return v_deck;
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- Bölüm adını değiştirme (boş ad = "Bölüm 3" gibi numarayla görünür).
-- Yalnızca deste sahibi, deste paylaşımda değilken.
-- ─────────────────────────────────────────────────────────────
create or replace function public.rename_chapter(p_chapter_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update chapters c
     set name = nullif(left(btrim(coalesce(p_name, '')), 60), '')
    from decks d
   where c.id = p_chapter_id and d.id = c.deck_id
     and d.user_id = auth.uid() and not coalesce(d.is_shared, false);
  if not found then raise exception 'chapter not found' using errcode = 'P0002'; end if;
end;
$$;

-- Yetkiler
revoke all on function public.rename_chapter(uuid, text) from public, anon;
grant execute on function public.rename_chapter(uuid, text) to authenticated;
revoke all on function public._wia_allowance(uuid) from public, anon, authenticated;
revoke all on function public.wia_begin(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.wia_finish(uuid, text, integer, text, integer, integer, integer, numeric) from public, anon, authenticated;
revoke all on function public.wia_official_decks(text) from public, anon, authenticated;
grant execute on function public._wia_allowance(uuid) to service_role;
grant execute on function public.wia_begin(uuid, text, uuid) to service_role;
grant execute on function public.wia_finish(uuid, text, integer, text, integer, integer, integer, numeric) to service_role;
grant execute on function public.wia_official_decks(text) to service_role;

revoke all on function public.wia_status() from public, anon;
grant execute on function public.wia_status() to authenticated;
revoke all on function public.wia_save_cards(uuid, jsonb, boolean, text, text, text, uuid, uuid[], text[]) from public, anon;
grant execute on function public.wia_save_cards(uuid, jsonb, boolean, text, text, text, uuid, uuid[], text[]) to authenticated;

commit;
