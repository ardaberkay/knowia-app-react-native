-- Keşfet > Sana Özel: kişiye günde 5 deste önerir.
--
--   1. sıra : çalıştığı dil destesinin bir sonraki seviyesi (A1..C2, N5..N1)
--   2.-3.   : son 30 günde çalıştıklarına benzeyenler (aynı dil, sonra aynı kategori)
--   4.      : ayarda seçtiği konulardan
--   5.      : farklı bir konudan
--   Uygun deste bulunmayan sırayı diğerleri doldurur. Eşitlikte son 30 günde en
--   çok kişinin çalıştığı, sonra en çok beğenilen, sonra hazır deste öne geçer.
--
-- Gelmeyenler: kendi desteleri, çalıştıkları, beğendikleri, gizledikleri,
-- engellediği kişilerin desteleri, seçtiği dillerde olmayanlar, 30 gün içinde
-- geçtikleri (✕). Uygun deste biterse geçtikleri en eskisinden başlayarak döner.
-- Liste gün boyu aynı kalır.
--
-- Yalnızca yeni tablo ve yeni fonksiyon ekler; var olan hiçbir şeyi değiştirmez.
-- SQL editöründe tek seferde çalıştır.

begin;

-- Kişinin ayarı ve bugünkü listesi. Yalnızca aşağıdaki fonksiyonlar okur ve yazar.
create table if not exists public.deck_suggestions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  topics integer[],        -- categories.sort_order; null = henüz sorulmadı
  language_ids uuid[],     -- null = kendi dili + İngilizce
  day date,                -- listenin günü (kişinin saatine göre)
  deck_ids uuid[] not null default '{}'
);
alter table public.deck_suggestions enable row level security;
revoke all on public.deck_suggestions from anon, authenticated;

-- Kime hangi deste gösterildi, hangisini geçti.
create table if not exists public.deck_suggestion_history (
  user_id uuid not null references auth.users (id) on delete cascade,
  deck_id uuid not null references public.decks (id) on delete cascade,
  shown_on date not null,
  skipped_at timestamptz,
  primary key (user_id, deck_id)
);
create index if not exists deck_suggestion_history_deck_idx
  on public.deck_suggestion_history (deck_id);
alter table public.deck_suggestion_history enable row level security;
revoke all on public.deck_suggestion_history from anon, authenticated;

-- Seviye sırası: A1..C2 = 1..6, N5..N1 = 1..5. Adında seviye yoksa null.
create or replace function public.deck_level(p_name text)
returns integer
language sql
immutable
set search_path to 'public'
as $$
  select coalesce(
    array_position(array['A1','A2','B1','B2','C1','C2'], substring(p_name from '\m([ABC][12])\M')),
    array_position(array['N5','N4','N3','N2','N1'], substring(p_name from '\m(N[1-5])\M'))
  );
$$;

-- Kişinin öneri dilleri: seçtikleri, seçmediyse kendi dili + İngilizce.
create or replace function public.deck_suggestion_languages(p_user_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(
    (select s.language_ids from deck_suggestions s where s.user_id = p_user_id),
    (select array_agg(l.id) from languages l
      where split_part(lower(l.language_code), '-', 1) in (
        'en',
        (select split_part(lower(p.language), '-', 1) from profiles p where p.id = p_user_id))),
    '{}');
$$;

-- Toplulukta ya da hazır olan desteler, dilleriyle. Arka yüz = cevapların dili;
-- yüz bilgisi olmayan destede bütün dilleri sayılır.
create or replace view public.suggestable_decks
with (security_invoker = true) as
  select d.id, d.name, d.user_id, d.is_admin_created, c.sort_order as topic,
         coalesce(l.front, case when cardinality(l.every) = 1 then l.every[1] end) as front,
         coalesce(l.back, l.every) as back,
         case when c.sort_order = 1 and d.is_admin_created then public.deck_level(d.name) end as level
  from public.decks d
  join public.categories c on c.id = d.category_id
  cross join lateral (
    select (array_agg(dl.language_id) filter (where dl.side = 'front'))[1] as front,
           array_agg(dl.language_id) filter (where dl.side = 'back') as back,
           array_agg(dl.language_id) as every
    from public.decks_languages dl where dl.deck_id = d.id
  ) l
  where (d.is_admin_created or d.is_shared) and d.card_count >= 10 and l.every is not null;
revoke all on public.suggestable_decks from anon, authenticated;

-- Bir günün destelerini seçer (yazmaz).
create or replace function public.pick_deck_suggestions(p_user_id uuid, p_day date, p_count integer)
returns uuid[]
language plpgsql
stable
security definer
set search_path to 'public'
set jit to off
as $$
declare
  v_languages uuid[] := deck_suggestion_languages(p_user_id);
  v_topics integer[];
  v_own uuid[];          -- uygulama dilinin satırları: bu dildeki desteler önce
  v_candidates jsonb;
  v_slots text[];
  v_slot text;
  v_pick record;
  v_ids uuid[] := '{}';
  v_used_topics integer[] := '{}';
  v_used_subjects text[] := '{}';
begin
  select coalesce(s.topics, '{}') into v_topics from deck_suggestions s where s.user_id = p_user_id;
  v_topics := coalesce(v_topics, '{}');
  select coalesce(array_agg(l.id), '{}') into v_own
    from languages l join profiles p on p.id = p_user_id
   where split_part(lower(l.language_code), '-', 1) = split_part(lower(p.language), '-', 1);

  with studied as (
    select ds.deck_id, max(ds.started_at) as last_at
    from decks_stats ds where ds.user_id = p_user_id group by ds.deck_id
  ),
  studied_decks as (
    select s.last_at, d.is_admin_created, d.name, c.sort_order as topic,
           (select dl.language_id from decks_languages dl
             where dl.deck_id = d.id and dl.side = 'front' limit 1) as front
    from studied s join decks d on d.id = s.deck_id
    left join categories c on c.id = d.category_id
  ),
  -- konu: dil destelerinde öğrenilen dil, diğerlerinde kategori
  recent as (
    select topic, case when topic = 1 and front is not null then 'L' || front else 'T' || topic end as subject,
           max(last_at) as last_at
    from studied_decks
    where topic is not null
      -- son 30 gün; o arada hiç çalışmadıysa en son ne çalıştıysa
      and last_at >= least(now() - interval '30 days', (select max(last_at) from studied))
    group by 1, 2
  ),
  -- dil başına ulaştığı en yüksek seviye ve ondan sonra var olan ilk seviye
  reached as (
    select r.front, r.level, r.last_at,
           (select min(x.level) from suggestable_decks x
             where x.front = r.front and x.level > r.level and x.back && v_languages) as next_level
    from (select front, max(deck_level(name)) as level, max(last_at) as last_at
          from studied_decks where topic = 1 and is_admin_created and front is not null
          group by front) r
    where r.level is not null
  ),
  people as (
    select ds.deck_id, count(distinct ds.user_id) as n
    from decks_stats ds
    where ds.started_at >= now() - interval '30 days' and ds.user_id <> p_user_id
    group by ds.deck_id
  ),
  likes as (
    select f.deck_id, count(*) as n from favorite_decks f group by f.deck_id
  ),
  candidates as (
    select x.id, x.topic,
           case when x.topic = 1 and x.front is not null then 'L' || x.front else 'T' || x.topic end as subject,
           case when x.level is not null then x.front end as series,
           coalesce(x.level = r.next_level, false) as is_next,
           r.last_at as series_at,
           case when h.skipped_at is not null then 2
                when h.shown_on > p_day - 7 then 1
                else 0 end as tier,
           h.skipped_at,
           case when x.back && v_own then 0 else 1 end as foreign_rank,
           coalesce(pe.n, 0) as people, coalesce(li.n, 0) as likes, x.is_admin_created as ready,
           x.level
    from suggestable_decks x
    left join reached r on r.front = x.front and x.level is not null
    left join deck_suggestion_history h on h.user_id = p_user_id and h.deck_id = x.id
      and (h.skipped_at is null or h.skipped_at > now() - interval '30 days')
    left join people pe on pe.deck_id = x.id
    left join likes li on li.deck_id = x.id
    where x.back && v_languages
      and (x.is_admin_created or x.user_id is distinct from p_user_id)
      -- bildiği seviyeler ve atlanacak seviyeler gelmez
      and (r.front is null or x.level = r.next_level)
      -- az önce geçtiği hemen dönmez
      and (h.skipped_at is null or h.skipped_at < now() - interval '1 day')
      and not exists (select 1 from studied s where s.deck_id = x.id)
      and not exists (select 1 from favorite_decks f where f.user_id = p_user_id and f.deck_id = x.id)
      and not exists (select 1 from user_hidden_decks u where u.user_id = p_user_id and u.deck_id = x.id)
      and not exists (select 1 from blocked_users b where b.blocker_id = p_user_id and b.blocked_id = x.user_id)
  )
  select jsonb_agg(jsonb_build_object(
           'id', c.id, 'topic', c.topic, 'subject', c.subject,
           'is_next', c.is_next, 'series_at', c.series_at, 'tier', c.tier,
           'foreign_rank', c.foreign_rank,
           'match', case when same.subject is not null then 0 when kin.topic is not null then 1 end,
           'match_at', coalesce(same.last_at, kin.last_at),
           'rank', c.rank))
    into v_candidates
    from (
      -- eşitlikte sıra her gün değişsin
      select x.*, row_number() over (order by x.tier, x.skipped_at, x.people desc, x.likes desc,
                                              x.ready desc, md5(x.id::text || p_day::text)) as rank
      from (
        -- bir dilin seviyelerinden yalnızca biri: en çok çalışılan, eşitse en kolayı
        select y.*, row_number() over (partition by coalesce(y.series, y.id)
                                       order by y.tier, y.foreign_rank, y.people desc, y.likes desc, y.level) as entry
        from candidates y
      ) x
      where x.entry = 1
    ) c
    left join recent same on same.subject = c.subject
    left join (select topic, max(last_at) as last_at from recent group by topic) kin on kin.topic = c.topic;

  if v_candidates is null then
    return v_ids;
  end if;

  if exists (select 1 from decks_stats where user_id = p_user_id) then
    v_slots := array['next', 'similar', 'similar', 'picked', 'other'];
  else
    v_slots := array['picked', 'picked', 'picked', 'picked', 'other'];
  end if;
  v_slots := v_slots[1:p_count]
    || array_fill('similar'::text, array[p_count]) || array_fill('picked'::text, array[p_count])
    || array_fill('other'::text, array[p_count]) || array_fill('any'::text, array[p_count]);

  foreach v_slot in array v_slots loop
    exit when cardinality(v_ids) >= p_count;
    select c.* into v_pick
      from jsonb_to_recordset(v_candidates) as c(
        id uuid, topic integer, subject text, is_next boolean, series_at timestamptz,
        tier integer, foreign_rank integer, match integer, match_at timestamptz, rank integer)
     where c.id <> all (v_ids)
       and case v_slot
             when 'next' then c.tier = 0 and c.is_next
             when 'similar' then c.tier = 0 and c.match is not null
             when 'picked' then c.tier = 0 and c.topic = any (v_topics)
             when 'other' then c.tier = 0 and c.match is null and c.topic <> all (v_used_topics)
             else true
           end
     order by
       case when v_slot = 'any' then c.tier end,
       c.foreign_rank,
       case when v_slot = 'next' then c.series_at end desc nulls last,
       case when v_slot = 'similar' then c.match end,
       -- aynı konudan üst üste gelmesin
       case when v_slot = 'similar' then cardinality(array_positions(v_used_subjects, c.subject)) end,
       case when v_slot = 'similar' then c.match_at end desc nulls last,
       case when v_slot in ('picked', 'any') and c.tier < 2 then cardinality(array_positions(v_used_topics, c.topic)) end,
       case when v_slot = 'picked' then md5(c.topic::text || p_day::text) end,
       c.rank
     limit 1;
    if found then
      v_ids := v_ids || v_pick.id;
      v_used_topics := v_used_topics || v_pick.topic;
      v_used_subjects := v_used_subjects || v_pick.subject;
    end if;
  end loop;

  return v_ids;
end;
$$;

-- Uygulamanın çağırdığı fonksiyon: ayar + bugünün kalan desteleri.
-- status: 'ready' | 'ask_topics' (yeni kişi) | 'ask_languages' (uygun deste yok) | 'done' (hepsi görüldü)
-- p_day: kişinin saatine göre bugün. p_refresh: listeyi yeniden seçer (ayar değişince).
create or replace function public.get_deck_suggestions(p_day date default null, p_refresh boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
set jit to off
as $$
declare
  c_count constant integer := 5;  -- günde kaç deste
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'UTC')::date;
  v_day date;
  v_row deck_suggestions;
  v_decks jsonb;
  v_status text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  v_day := coalesce(p_day, v_today);
  v_day := least(greatest(v_day, v_today - 1), v_today + 1);  -- saat dilimi farkı kadar

  insert into deck_suggestions (user_id) values (v_uid) on conflict (user_id) do nothing;
  select * into v_row from deck_suggestions where user_id = v_uid for update;

  if v_row.topics is null and not exists (select 1 from decks_stats where user_id = v_uid) then
    v_status := 'ask_topics';
  else
    if p_refresh or v_row.day is distinct from v_day or cardinality(v_row.deck_ids) = 0 then
      v_row.deck_ids := pick_deck_suggestions(v_uid, v_day, c_count);
      update deck_suggestions set day = v_day, deck_ids = v_row.deck_ids where user_id = v_uid;
      insert into deck_suggestion_history (user_id, deck_id, shown_on)
        select v_uid, x, v_day from unnest(v_row.deck_ids) x
        on conflict (user_id, deck_id) do update set shown_on = excluded.shown_on, skipped_at = null;
    end if;

    select jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'to_name', d.to_name, 'description', d.description,
        'card_count', d.card_count, 'user_id', d.user_id, 'category_id', d.category_id,
        'is_shared', d.is_shared, 'is_admin_created', d.is_admin_created,
        'shared_at', d.shared_at, 'updated_at', d.updated_at, 'created_at', d.created_at,
        'profiles', (select jsonb_build_object('username', p.username, 'image_url', p.image_url)
                     from profiles p where p.id = d.user_id),
        'categories', jsonb_build_object('id', c.id, 'name', c.name, 'sort_order', c.sort_order),
        'decks_languages', (select jsonb_agg(jsonb_build_object('language_id', dl.language_id, 'side', dl.side)
                                             order by case dl.side when 'front' then 0 when 'back' then 1 else 2 end)
                            from decks_languages dl where dl.deck_id = d.id),
        'chapter_count', (select count(*) from chapters ch where ch.deck_id = d.id),
        'is_favorite', false) order by o.n)
      into v_decks
      from unnest(v_row.deck_ids) with ordinality o(id, n)
      join decks d on d.id = o.id and (d.is_admin_created or d.is_shared)
      join categories c on c.id = d.category_id
     where not exists (select 1 from deck_suggestion_history h
                        where h.user_id = v_uid and h.deck_id = d.id and h.skipped_at is not null)
       and not exists (select 1 from favorite_decks f where f.user_id = v_uid and f.deck_id = d.id)
       and not exists (select 1 from decks_stats s where s.user_id = v_uid and s.deck_id = d.id)
       and not exists (select 1 from user_hidden_decks u where u.user_id = v_uid and u.deck_id = d.id)
       and not exists (select 1 from blocked_users b where b.blocker_id = v_uid and b.blocked_id = d.user_id);

    v_status := case when cardinality(v_row.deck_ids) = 0 then 'ask_languages'
                     when v_decks is null then 'done'
                     else 'ready' end;
  end if;

  return jsonb_build_object(
    'status', v_status,
    'decks', coalesce(v_decks, '[]'::jsonb),
    'topics', to_jsonb(coalesce(v_row.topics, '{}')),
    'language_ids', to_jsonb(deck_suggestion_languages(v_uid)),
    -- seçilebilen diller: destesi olanlar
    'language_options', (select coalesce(jsonb_agg(distinct b.id), '[]'::jsonb)
                         from suggestable_decks x cross join lateral unnest(x.back) b(id)));
end;
$$;

-- Ayarı kaydeder ve bugünün listesini yeniden seçer. null bırakılan ayar değişmez.
create or replace function public.save_deck_suggestion_settings(
  p_topics integer[] default null, p_language_ids uuid[] default null, p_day date default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if cardinality(p_topics) > 50 or cardinality(p_language_ids) > 100 then
    raise exception 'too many values' using errcode = '22023';
  end if;
  insert into deck_suggestions as s (user_id, topics, language_ids)
    values (v_uid, p_topics, p_language_ids)
    on conflict (user_id) do update
      set topics = coalesce(excluded.topics, s.topics),
          language_ids = coalesce(excluded.language_ids, s.language_ids);
  return get_deck_suggestions(p_day, true);
end;
$$;

-- ✕: deste 30 gün önerilmez.
create or replace function public.skip_deck_suggestion(p_deck_id uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update deck_suggestion_history set skipped_at = now()
   where user_id = auth.uid() and deck_id = p_deck_id;
$$;

-- İç fonksiyonlar dışarıya kapalı; uygulama yalnızca son üçünü çağırır.
revoke all on function public.deck_suggestion_languages(uuid) from public, anon, authenticated;
revoke all on function public.pick_deck_suggestions(uuid, date, integer) from public, anon, authenticated;
revoke all on function public.get_deck_suggestions(date, boolean) from public, anon;
revoke all on function public.save_deck_suggestion_settings(integer[], uuid[], date) from public, anon;
revoke all on function public.skip_deck_suggestion(uuid) from public, anon;
grant execute on function public.get_deck_suggestions(date, boolean) to authenticated;
grant execute on function public.save_deck_suggestion_settings(integer[], uuid[], date) to authenticated;
grant execute on function public.skip_deck_suggestion(uuid) to authenticated;

commit;
