-- İlerleme sayıları büyük destelerde hızlı + bölüm numaralarını tek seferde düzeltme.
--
-- list_cards'taki sorunun aynısı üç fonksiyonda daha vardı: "security invoker"
-- oldukları için destenin BÜTÜN kartları satır satır erişim kuralından (iki
-- EXISTS) geçerek sayılıyordu. Binlerce kartlı destede (ör. Oxford) her
-- açılışta binlerce kontrol.
--  1) card_progress_counts       DeckDetail'deki yüzde ve dört sayı
--  2) get_deck_chapters_progress bölüm sayıları (sheet, Bölümler, Bölüm Kartları)
--  3) list_in_progress_decks     Ana Sayfa "Çalıştığım Desteler" + listesi;
--     ayrıca başlanan HER destenin kartlarını sayıp sonra sayfalıyordu
--  4) reorder_chapter_ordinals   YENİ: bölüm silince numaralar tek komutta
--     (uygulama her bölüm için ayrı istek atıyordu)
--
-- 1-3: erişim bir kez kontrol edilir (kendi destesi, paylaşılmış ya da resmi
-- deste; decks / cards RLS'teki kuralın aynısı), kullanıcı kimliği bir kez
-- alınır, kartlar kuralsız sayılır (security definer). İmza, dönen kolonlar,
-- sıralama ve şikayet edilen kartların hariç tutulması AYNI.
-- NOT: decks / cards okuma kuralları (RLS) değişirse 1-3'teki erişim
-- kontrolü de güncellenmeli.
--
-- SQL editöründe tek seferde çalıştır. Tek transaction. Tekrar çalıştırılabilir.

begin;

-- ─── 1) card_progress_counts ───────────────────────────────────────────────
create or replace function public.card_progress_counts(
  p_deck_id uuid,
  p_scope text default 'deck',
  p_chapter_id uuid default null
)
returns table (total integer, learned integer, learning integer)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (
    select 1 from public.decks d
    where d.id = p_deck_id
      and (d.user_id = v_uid or coalesce(d.is_shared, false) or coalesce(d.is_admin_created, false))
  ) then
    return query select 0, 0, 0;
    return;
  end if;

  return query
  select count(*)::int,
         count(*) filter (where ucp.status = 'learned')::int,
         count(*) filter (where ucp.status = 'learning')::int
  from public.cards c
  left join public.user_card_progress ucp
    on ucp.card_id = c.id and ucp.user_id = v_uid
  where c.deck_id = p_deck_id
    and (
      p_scope = 'deck'
      or (p_scope = 'chapter' and c.chapter_id = p_chapter_id)
      or (p_scope = 'unassigned' and c.chapter_id is null)
    )
    and not exists (
      select 1 from public.reports r
      where r.reporter_id = v_uid and r.report_type = 'card' and r.target_id = c.id
    );
end;
$$;

revoke all on function public.card_progress_counts(uuid, text, uuid) from public, anon;
grant execute on function public.card_progress_counts(uuid, text, uuid) to authenticated;

-- ─── 2) get_deck_chapters_progress ─────────────────────────────────────────
-- p_user_id is kept for the app's call but NOT used: the counts are always the
-- caller's own (auth.uid()), so nobody can read another user's progress.
create or replace function public.get_deck_chapters_progress(p_deck_id uuid, p_user_id uuid)
returns table (
  scope_key text,
  chapter_id uuid,
  ordinal integer,
  total_count integer,
  learned_count integer,
  learning_count integer,
  new_count integer,
  progress numeric
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (
    select 1 from public.decks d
    where d.id = p_deck_id
      and (d.user_id = v_uid or coalesce(d.is_shared, false) or coalesce(d.is_admin_created, false))
  ) then
    return;
  end if;

  return query
  with counts as (
    -- one pass over the deck's cards (reported ones out), grouped by chapter
    select c.chapter_id,
           count(*)::int as total_count,
           (count(*) filter (where ucp.status = 'learned'))::int as learned_count,
           (count(*) filter (where ucp.status = 'learning'))::int as learning_count
    from public.cards c
    left join public.user_card_progress ucp
      on ucp.card_id = c.id and ucp.user_id = v_uid
    where c.deck_id = p_deck_id
      and not exists (
        select 1 from public.reports r
        where r.reporter_id = v_uid and r.report_type = 'card' and r.target_id = c.id
      )
    group by c.chapter_id
  ),
  rows_out as (
    -- every chapter (also empty ones)
    select ch.id::text as scope_key,
           ch.id as chapter_id,
           ch.ordinal::int as ordinal,
           coalesce(k.total_count, 0) as total_count,
           coalesce(k.learned_count, 0) as learned_count,
           coalesce(k.learning_count, 0) as learning_count
    from public.chapters ch
    left join counts k on k.chapter_id = ch.id
    where ch.deck_id = p_deck_id

    union all

    -- the unassigned row, always there (0s when none)
    select 'unassigned'::text, null::uuid, null::int,
           coalesce((select k.total_count from counts k where k.chapter_id is null), 0),
           coalesce((select k.learned_count from counts k where k.chapter_id is null), 0),
           coalesce((select k.learning_count from counts k where k.chapter_id is null), 0)
  )
  select o.scope_key, o.chapter_id, o.ordinal, o.total_count, o.learned_count, o.learning_count,
         greatest(o.total_count - o.learned_count - o.learning_count, 0)::int as new_count,
         case when o.total_count = 0 then 0
              else round(o.learned_count::numeric / o.total_count::numeric, 4) end as progress
  from rows_out o
  order by o.ordinal nulls last;
end;
$$;

-- Was also granted to anon (it has no use there).
revoke all on function public.get_deck_chapters_progress(uuid, uuid) from public, anon;
grant execute on function public.get_deck_chapters_progress(uuid, uuid) to authenticated;

-- ─── 3) list_in_progress_decks ─────────────────────────────────────────────
-- Same filters, order and fields. The card counts are now made only for the
-- decks of the requested page (the order never depended on them).
create or replace function public.list_in_progress_decks(
  p_search text default null,
  p_sort text default 'default',
  p_category_sort_orders integer[] default null,
  p_language_ids uuid[] default null,
  p_favorites_only boolean default false,
  p_offset integer default 0,
  p_limit integer default null
)
returns setof jsonb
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
  with started as (
    select ds.deck_id, max(ds.started_at) as last_started_at
    from public.decks_stats ds
    where ds.user_id = v_uid
    group by ds.deck_id
  ),
  picked as (
    select d, cat, fd, st,
           public.search_rank(d.name, d.to_name, v_s) as r_search,
           case when p_sort = 'az' then public.norm_search(d.name) end as r_az,
           count(*) over () as total_count
    from started st
    join public.decks d on d.id = st.deck_id
    left join public.categories cat on cat.id = d.category_id
    left join public.favorite_decks fd on fd.deck_id = d.id and fd.user_id = v_uid
    -- Same rule as the decks RLS: own deck, shared deck or official deck.
    where (d.user_id = v_uid or coalesce(d.is_shared, false) or coalesce(d.is_admin_created, false))
      and not exists (select 1 from public.blocked_users b where b.blocker_id = v_uid and b.blocked_id = d.user_id)
      and not exists (select 1 from public.user_hidden_decks h where h.user_id = v_uid and h.deck_id = d.id)
      and (not coalesce(p_favorites_only, false) or fd.deck_id is not null)
      and (
        p_category_sort_orders is null or cardinality(p_category_sort_orders) = 0
        or cat.sort_order = any(p_category_sort_orders)
      )
      and (
        p_language_ids is null or cardinality(p_language_ids) = 0
        or exists (select 1 from public.decks_languages dl2 where dl2.deck_id = d.id and dl2.language_id = any(p_language_ids))
      )
      and (
        v_s is null
        or strpos(public.norm_search(coalesce(d.name, '') || ' ' || coalesce(d.to_name, '')), v_s) > 0
      )
  ),
  page as (
    select * from picked x
    order by x.r_search, x.r_az asc nulls last, (x.st).last_started_at desc nulls last, (x.d).id desc
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(coalesce(p_limit, 500), 500)
  )
  select jsonb_build_object(
    'id', (x.d).id,
    'name', (x.d).name,
    'to_name', (x.d).to_name,
    'description', (x.d).description,
    'card_count', (x.d).card_count,
    'user_id', (x.d).user_id,
    'category_id', (x.d).category_id,
    'is_shared', (x.d).is_shared,
    'is_admin_created', (x.d).is_admin_created,
    'shared_at', (x.d).shared_at,
    'updated_at', (x.d).updated_at,
    'created_at', (x.d).created_at,
    'profiles', (select jsonb_build_object('username', p.username, 'image_url', p.image_url)
                 from public.profiles p where p.id = (x.d).user_id),
    'categories', case when (x.cat).id is null then null
                       else jsonb_build_object('id', (x.cat).id, 'name', (x.cat).name, 'sort_order', (x.cat).sort_order) end,
    'decks_languages', coalesce((select jsonb_agg(jsonb_build_object('language_id', dl.language_id))
                                 from public.decks_languages dl where dl.deck_id = (x.d).id), '[]'::jsonb),
    'chapter_count', (select count(*) from public.chapters ch where ch.deck_id = (x.d).id),
    'is_favorite', (x.fd).deck_id is not null,
    'favorited_at', (x.fd).created_at,
    'last_started_at', (x.st).last_started_at,
    'progress_total', pc.total,
    'learned_count', pc.learned,
    'learning_count', pc.learning,
    'total_count', x.total_count
  )
  from page x
  cross join lateral (
    select count(*)::int as total,
           count(*) filter (where ucp.status = 'learned')::int as learned,
           count(*) filter (where ucp.status = 'learning')::int as learning
    from public.cards c
    left join public.user_card_progress ucp on ucp.card_id = c.id and ucp.user_id = v_uid
    where c.deck_id = (x.d).id
      and not exists (
        select 1 from public.reports r
        where r.reporter_id = v_uid and r.report_type = 'card' and r.target_id = c.id
      )
  ) pc
  order by x.r_search, x.r_az asc nulls last, (x.st).last_started_at desc nulls last, (x.d).id desc;
end;
$$;

revoke all on function public.list_in_progress_decks(text, text, integer[], uuid[], boolean, integer, integer) from public, anon;
grant execute on function public.list_in_progress_decks(text, text, integer[], uuid[], boolean, integer, integer) to authenticated;

-- ─── 4) reorder_chapter_ordinals (new) ─────────────────────────────────────
-- Renumbers a deck's chapters 1, 2, 3… (after a delete) in two statements.
-- "security invoker": the chapters update rule still applies (owner, deck not
-- shared). Two steps because of unique (deck_id, ordinal) and ordinal > 0:
-- first every ordinal + 1000 (free numbers, at most 40 chapters), then the
-- final 1..n. Nothing happens when the numbers already run 1..n.
create or replace function public.reorder_chapter_ordinals(p_deck_id uuid)
returns void
language plpgsql
security invoker
set search_path to 'public'
as $$
begin
  if not exists (
    select 1
    from (
      select ch.ordinal, row_number() over (order by ch.ordinal, ch.created_at) as rn
      from public.chapters ch
      where ch.deck_id = p_deck_id
    ) x
    where x.ordinal <> x.rn
  ) then
    return;
  end if;

  update public.chapters
  set ordinal = ordinal + 1000
  where deck_id = p_deck_id;

  update public.chapters ch
  set ordinal = x.rn
  from (
    select c.id, row_number() over (order by c.ordinal, c.created_at) as rn
    from public.chapters c
    where c.deck_id = p_deck_id
  ) x
  where ch.id = x.id;
end;
$$;

revoke all on function public.reorder_chapter_ordinals(uuid) from public, anon;
grant execute on function public.reorder_chapter_ordinals(uuid) to authenticated;

commit;
