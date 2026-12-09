-- Knowia arama iyileştirmesi
-- * Aksanlar ve Türkçe harfler yok sayılır (é=e, ñ=n, ç=c, ş=s, ğ=g, ö=o, ü=u ...)
-- * Kelime sırası önemsiz: "a1 ingilizce" -> "İngilizce A1 Başlangıç"
-- * Deste aramaları açıklamada da arar (bu eşleşmeler en altta)
-- Fonksiyon adları, parametreler, dönüş tipleri ve yetkiler aynı kalır.

begin;

CREATE OR REPLACE FUNCTION public.norm_search(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public'
AS $function$
  -- Keep the two translate() lists identical to FOLD_FROM / FOLD_TO in services/CardService.js.
  select nullif(lower(translate(translate(btrim(normalize(coalesce(p, ''), NFC)), 'İIı', 'iii'),
    'àáâãäåāăąÀÁÂÃÄÅĀĂĄçćĉċčÇĆĈĊČďđĎĐèéêëēĕėęěÈÉÊËĒĔĖĘĚĝğġģĜĞĠĢĥħĤĦìíîïĩīĭįÌÍÎÏĨĪĬĮĵĴķĶĺļľŀłĹĻĽĿŁñńņňÑŃŅŇòóôõöøōŏőÒÓÔÕÖØŌŎŐŕŗřŔŖŘśŝşšșŚŜŞŠȘţťŧțŢŤŦȚùúûüũūŭůűųÙÚÛÜŨŪŬŮŰŲŵŴýÿŷÝŸŶźżžŹŻŽ',
    'aaaaaaaaaaaaaaaaaaccccccccccddddeeeeeeeeeeeeeeeeeegggggggghhhhiiiiiiiiiiiiiiiijjkkllllllllllnnnnnnnnoooooooooooooooooorrrrrrssssssssssttttttttuuuuuuuuuuuuuuuuuuuuwwyyyyyyzzzzzz')), '')
$function$;

CREATE OR REPLACE FUNCTION public.search_match(p_text text, p_s text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public'
AS $function$
  -- p_s is already norm_search'ed. True when every word of p_s is in p_text (any order).
  select p_s is null
    or not exists (
      select 1
      from regexp_split_to_table(p_s, '\s+') w
      where w <> '' and strpos(coalesce(public.norm_search(p_text), ''), w) = 0
    )
$function$;

CREATE OR REPLACE FUNCTION public.search_rank(p_main text, p_other text, p_s text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public'
AS $function$
  select case
    when p_s is null then 0
    when left(coalesce(public.norm_search(p_main), ''), length(p_s)) = p_s then 0
    when strpos(' ' || coalesce(public.norm_search(p_main), ''), ' ' || p_s) > 0 then 1
    when strpos(coalesce(public.norm_search(p_main), ''), p_s) > 0 then 2
    when public.search_match(p_main, p_s) then 2
    when left(coalesce(public.norm_search(p_other), ''), length(p_s)) = p_s
      or strpos(' ' || coalesce(public.norm_search(p_other), ''), ' ' || p_s) > 0 then 3
    when public.search_match(coalesce(p_main, '') || ' ' || coalesce(p_other, ''), p_s) then 3
    else 4
  end
$function$;

CREATE OR REPLACE FUNCTION public.list_decks(p_category text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'default'::text, p_category_sort_orders integer[] DEFAULT NULL::integer[], p_language_ids uuid[] DEFAULT NULL::uuid[], p_favorites_only boolean DEFAULT false, p_offset integer DEFAULT 0, p_limit integer DEFAULT NULL::integer)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with q as (select public.norm_search(p_search) as s, auth.uid() as uid)
  select jsonb_build_object(
    'id', d.id,
    'name', d.name,
    'to_name', d.to_name,
    'description', d.description,
    'card_count', d.card_count,
    'user_id', d.user_id,
    'category_id', d.category_id,
    'is_shared', d.is_shared,
    'is_admin_created', d.is_admin_created,
    'shared_at', d.shared_at,
    'updated_at', d.updated_at,
    'created_at', d.created_at,
    'profiles', (select jsonb_build_object('username', p.username, 'image_url', p.image_url)
                 from public.profiles p where p.id = d.user_id),
    'categories', case when cat.id is null then null
                       else jsonb_build_object('id', cat.id, 'name', cat.name, 'sort_order', cat.sort_order) end,
    'decks_languages', coalesce((select jsonb_agg(jsonb_build_object('language_id', dl.language_id))
                                 from public.decks_languages dl where dl.deck_id = d.id), '[]'::jsonb),
    'chapter_count', (select count(*) from public.chapters ch where ch.deck_id = d.id),
    'is_favorite', fd.deck_id is not null,
    'favorited_at', fd.created_at
  )
  from public.decks d
  cross join q
  left join public.categories cat on cat.id = d.category_id
  left join public.favorite_decks fd on fd.deck_id = d.id and fd.user_id = q.uid
  where
    case p_category
      when 'myDecks' then d.user_id = q.uid and d.is_admin_created = false
      when 'defaultDecks' then d.is_admin_created = true
      when 'communityDecks' then d.is_shared = true and d.is_admin_created = false
      when 'favorites' then fd.deck_id is not null
      else false
    end
    -- engellenen kullanıcıların ve gizlenen destelerin desteleri (kendi destelerin hariç)
    and (
      p_category = 'myDecks'
      or (
        not exists (select 1 from public.blocked_users b where b.blocker_id = q.uid and b.blocked_id = d.user_id)
        and not exists (select 1 from public.user_hidden_decks h where h.user_id = q.uid and h.deck_id = d.id)
      )
    )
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
      q.s is null
      or public.search_match(coalesce(d.name, '') || ' ' || coalesce(d.to_name, '') || ' ' || coalesce(d.description, ''), q.s)
    )
  order by
    public.search_rank(d.name, d.to_name, q.s),
    case when p_sort = 'az' then public.norm_search(d.name) end asc nulls last,
    case p_category
      when 'communityDecks' then d.shared_at
      when 'favorites' then fd.created_at
      else d.updated_at
    end desc nulls last,
    d.id desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(coalesce(p_limit, 500), 500)
$function$;

CREATE OR REPLACE FUNCTION public.list_in_progress_decks(p_search text DEFAULT NULL::text, p_sort text DEFAULT 'default'::text, p_category_sort_orders integer[] DEFAULT NULL::integer[], p_language_ids uuid[] DEFAULT NULL::uuid[], p_favorites_only boolean DEFAULT false, p_offset integer DEFAULT 0, p_limit integer DEFAULT NULL::integer)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with q as (select public.norm_search(p_search) as s, auth.uid() as uid),
  started as (
    select ds.deck_id, max(ds.started_at) as last_started_at
    from public.decks_stats ds, q
    where ds.user_id = q.uid
    group by ds.deck_id
  ),
  picked as (
    select d, cat, fd, st,
           count(*) over () as total_count
    from started st
    cross join q
    join public.decks d on d.id = st.deck_id
    left join public.categories cat on cat.id = d.category_id
    left join public.favorite_decks fd on fd.deck_id = d.id and fd.user_id = q.uid
    where not exists (select 1 from public.blocked_users b where b.blocker_id = q.uid and b.blocked_id = d.user_id)
      and not exists (select 1 from public.user_hidden_decks h where h.user_id = q.uid and h.deck_id = d.id)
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
        q.s is null
        or public.search_match(coalesce(d.name, '') || ' ' || coalesce(d.to_name, '') || ' ' || coalesce(d.description, ''), q.s)
      )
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
    -- same counting as DeckDetail (card_progress_counts): reported cards left out
    'progress_total', pc.total,
    'learned_count', pc.learned,
    'learning_count', pc.learning,
    'total_count', x.total_count
  )
  from picked x
  cross join lateral (
    select count(*)::int as total,
           count(*) filter (where ucp.status = 'learned')::int as learned,
           count(*) filter (where ucp.status = 'learning')::int as learning
    from public.cards c
    left join public.user_card_progress ucp on ucp.card_id = c.id and ucp.user_id = auth.uid()
    where c.deck_id = (x.d).id
      and not exists (
        select 1 from public.reports r
        where r.reporter_id = auth.uid() and r.report_type = 'card' and r.target_id = c.id
      )
  ) pc
  order by
    public.search_rank((x.d).name, (x.d).to_name, public.norm_search(p_search)),
    case when p_sort = 'az' then public.norm_search((x.d).name) end asc nulls last,
    (x.st).last_started_at desc nulls last,
    (x.d).id desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(coalesce(p_limit, 500), 500)
$function$;

CREATE OR REPLACE FUNCTION public.list_cards(p_deck_id uuid, p_scope text DEFAULT 'deck'::text, p_chapter_id uuid DEFAULT NULL::uuid, p_filter text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'original'::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, question text, answer text, created_at timestamp with time zone, image text, chapter_id uuid, status text, is_favorite boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_s text := public.norm_search(p_search);
  v_order text;
begin
  if v_uid is null then
    return;
  end if;

  -- Same rule as the cards RLS: own deck, shared deck or official deck.
  if not exists (
    select 1 from public.decks d
    where d.id = p_deck_id
      and (d.user_id = v_uid or coalesce(d.is_shared, false) or coalesce(d.is_admin_created, false))
  ) then
    return;
  end if;

  -- Fixed strings only (no user input in the SQL text).
  v_order := case
    when v_s is not null then
      'public.search_rank(c.question, c.answer, $5), '
      || 'case when $6 = ''az'' then public.norm_search(c.question) end asc nulls last, '
      || 'c.created_at desc, c.id desc'
    when p_sort = 'az' then
      'public.norm_search(c.question) asc nulls last, c.created_at desc, c.id desc'
    else
      'c.created_at desc, c.id desc'
  end;

  -- EXECUTE plans with the real values, so the index above is used.
  return query execute format($q$
    select c.id, c.question, c.answer, c.created_at, c.image, c.chapter_id,
           coalesce(ucp.status, 'new')::text as status,
           (fc.card_id is not null) as is_favorite
    from public.cards c
    left join public.user_card_progress ucp
      on ucp.card_id = c.id and ucp.user_id = $1
    left join public.favorite_cards fc
      on fc.card_id = c.id and fc.user_id = $1
    where c.deck_id = $2
      and (
        $3 = 'deck'
        or ($3 = 'chapter' and c.chapter_id = $4)
        or ($3 = 'unassigned' and c.chapter_id is null)
      )
      and not exists (
        select 1 from public.reports r
        where r.reporter_id = $1 and r.report_type = 'card' and r.target_id = c.id
      )
      and (
        $7 is null
        or ($7 = 'learned' and ucp.status = 'learned')
        or ($7 = 'unlearned' and coalesce(ucp.status, 'new') <> 'learned')
        or ($7 = 'fav' and fc.card_id is not null)
      )
      and (
        $5 is null
        or public.search_match(coalesce(c.question, '') || ' ' || coalesce(c.answer, ''), $5)
      )
    order by %s
    offset $8
    limit $9
  $q$, v_order)
  using v_uid, p_deck_id, p_scope, p_chapter_id, v_s, p_sort, p_filter,
        greatest(coalesce(p_offset, 0), 0),
        least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_favorite_cards(p_filter text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'original'::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, question text, answer text, created_at timestamp with time zone, image text, favorited_at timestamp with time zone, status text, deck_id uuid, deck_name text, deck_to_name text, deck_user_id uuid, category_id uuid, category_name text, category_sort_order integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      or public.search_match(coalesce(c.question, '') || ' ' || coalesce(c.answer, ''), v_s)
    )
  order by
    public.search_rank(c.question, c.answer, v_s),
    case when p_sort = 'az' then public.norm_search(c.question) end asc nulls last,
    fc.created_at desc,
    c.id desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$function$;


-- Kendi kendini doğrulama: biri tutmazsa hepsi geri alınır.
do $$
begin
  if public.norm_search('  Español ÇİÇEK Kuş Über ') <> 'espanol cicek kus uber' then
    raise exception 'norm_search beklenen sonucu vermedi';
  end if;
  if not public.search_match('İngilizce A1 Başlangıç', public.norm_search('a1 ingilizce')) then
    raise exception 'search_match kelime sırası testi tutmadı';
  end if;
  if public.search_match('İngilizce A1', public.norm_search('a1 almanca')) then
    raise exception 'search_match yanlış eşleşme verdi';
  end if;
end $$;

commit;
