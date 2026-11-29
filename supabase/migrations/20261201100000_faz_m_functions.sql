-- Faz M: kullanılmayan fonksiyon silinir; kartları satır satır RLS ile okuyan
-- iki fonksiyon erişimi bir kez kontrol eder.
--
-- 1) get_cards_to_learn silinir: swipe oturumundan (Faz 2) beri hiçbir ekran
--    çağırmıyor. 1.2.0'da (50c00a4) sadece kullanılmayan bir servis
--    fonksiyonunda tanımı var, hiçbir ekrandan çağrılmıyor. Şimdiki kodda o
--    servis fonksiyonu da silindi.
--
-- 2) list_favorite_cards ve chapter_future_reviews "security invoker" idi:
--    okunan her kart satırında kartların RLS kuralları (iki EXISTS) ve
--    auth.uid() ayrı ayrı çalışıyordu. Artık "security definer": kullanıcı bir
--    kez alınır, deste erişimi RLS'teki kuralın aynısıyla (kendi destesi,
--    paylaşılmış ya da resmi deste) kontrol edilir:
--    - chapter_future_reviews: tek deste, kontrol bir kez, başta.
--    - list_favorite_cards: favoriler birçok desteden gelir; kural, zaten
--      join'lenen deste satırında koşul olarak uygulanır (ek sorgu yok).
--      Paylaşımdan kalkmış bir destenin kartı eskisi gibi görünmez.
--
-- 3) Kopya index'ler silinir (aşağıda tek tek: hangisinin kapsadığı yazıyor).
--
-- İmzalar ve dönen kolonlar aynı; uygulamada değişiklik gerekmez.
-- SQL editöründe tek seferde çalıştır. Tek transaction. Tekrar çalıştırılabilir.

begin;

-- ─────────────────────────────────────────────────────────────
-- 1) Kullanılmayan fonksiyon
-- ─────────────────────────────────────────────────────────────
drop function if exists public.get_cards_to_learn(uuid, uuid, uuid, boolean, integer, integer);

-- ─────────────────────────────────────────────────────────────
-- 2a) Favori kartlar (20261128130000_faz3_search_rank.sql'deki sorgunun
--     aynısı; erişim kuralı deste satırında, auth.uid() bir kez)
-- ─────────────────────────────────────────────────────────────
create or replace function public.list_favorite_cards(
  p_filter text default null,
  p_search text default null,
  p_sort text default 'original',
  p_offset integer default 0,
  p_limit integer default 50
)
returns table (
  id uuid,
  question text,
  answer text,
  created_at timestamptz,
  image text,
  favorited_at timestamptz,
  status text,
  deck_id uuid,
  deck_name text,
  deck_to_name text,
  deck_user_id uuid,
  category_id uuid,
  category_name text,
  category_sort_order integer
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_s text := public.norm_search(p_search);
begin
  if v_uid is null then
    return;
  end if;

  return query
  select c.id, c.question, c.answer, c.created_at, c.image,
         fc.created_at as favorited_at,
         coalesce(ucp.status, 'new')::text as status,
         d.id, d.name, d.to_name, d.user_id,
         cat.id, cat.name, cat.sort_order::integer
  from public.favorite_cards fc
  join public.cards c on c.id = fc.card_id
  join public.decks d on d.id = c.deck_id
  left join public.categories cat on cat.id = d.category_id
  left join public.user_card_progress ucp
    on ucp.card_id = c.id and ucp.user_id = v_uid
  where fc.user_id = v_uid
    -- the cards RLS rule: own deck, shared deck or official deck
    and (d.user_id = v_uid or coalesce(d.is_shared, false) or coalesce(d.is_admin_created, false))
    and not exists (
      select 1 from public.reports r
      where r.reporter_id = v_uid and r.report_type = 'card' and r.target_id = c.id
    )
    and (
      p_filter is null
      or (p_filter = 'learned' and ucp.status = 'learned')
      or (p_filter = 'unlearned' and coalesce(ucp.status, 'new') <> 'learned')
    )
    and (
      v_s is null
      or strpos(public.norm_search(coalesce(c.question, '') || ' ' || coalesce(c.answer, '')), v_s) > 0
    )
  order by
    public.search_rank(c.question, c.answer, v_s),
    case when p_sort = 'az' then public.norm_search(c.question) end asc nulls last,
    fc.created_at desc,
    c.id desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;

revoke all on function public.list_favorite_cards(text, text, text, integer, integer) from public, anon;
grant execute on function public.list_favorite_cards(text, text, text, integer, integer) to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 2b) Bölümün gelecekteki tekrarları (20261128120000'deki sorgunun aynısı;
--     deste erişimi bir kez)
-- ─────────────────────────────────────────────────────────────
create or replace function public.chapter_future_reviews(
  p_deck_id uuid,
  p_chapter_id uuid
)
returns table (nearest_at timestamptz, nearest_count integer, farthest_at timestamptz)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;
  if not exists (
    select 1 from public.decks d
    where d.id = p_deck_id
      and (d.user_id = v_uid or coalesce(d.is_shared, false) or coalesce(d.is_admin_created, false))
  ) then
    return;
  end if;

  return query
  with r as (
    select ucp.next_review
    from public.cards c
    join public.user_card_progress ucp
      on ucp.card_id = c.id and ucp.user_id = v_uid
    where c.deck_id = p_deck_id
      and c.chapter_id = p_chapter_id
      and ucp.status <> 'learned'
      and ucp.next_review > now()
      and not exists (
        select 1 from public.reports rp
        where rp.reporter_id = v_uid and rp.report_type = 'card' and rp.target_id = c.id
      )
  )
  select min(r.next_review),
         (select count(*)::int from r r2 where r2.next_review = (select min(r3.next_review) from r r3)),
         max(r.next_review)
  from r
  having count(*) > 0;
end;
$$;

revoke all on function public.chapter_future_reviews(uuid, uuid) from public, anon;
grant execute on function public.chapter_future_reviews(uuid, uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 3) Kopya index'ler: aynı sütunları başka bir index zaten kapsıyor; her
--    yazımda (kayıt, deste açma, kart ekleme) boşuna güncelleniyorlardı.
--    Hiçbiri adıyla kullanılmıyor.
-- ─────────────────────────────────────────────────────────────
-- profiles.username iki kez benzersiz: profiles_username_unique kalıyor
alter table public.profiles drop constraint if exists unique_username;
-- (deck_id) → decks_stats_dekc_id_user_id_idx (deck_id, user_id) kapsıyor
drop index if exists public.decks_stats_dekc_id_idx;
-- (user_id) → decks_stats_user_deck_day_key / decks_stats_user_deck_started_idx kapsıyor
drop index if exists public.decks_stats_user_id_idx;
-- (deck_id, chapter_id, created_at) → 30 Kasım'daki
-- cards_deck_chapter_created_desc_idx (deck_id, chapter_id, created_at desc, id desc) kapsıyor
drop index if exists public.cards_deck_chapter_created_idx;

commit;
