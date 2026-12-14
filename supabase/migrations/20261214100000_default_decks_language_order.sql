-- Hazır desteler için dil önceliği.
-- Hazır desteler: önce kullanıcının uygulama dilindeki desteler (profiles.language,
-- destenin ön ya da arka yüzü), sonra İngilizce desteler, sonra diğerleri; her grup
-- kendi içinde alfabetik. Profilde dil yoksa İngilizce sayılır. Diğer listeler aynı kalır.
-- Dil rozeti için eklenen ön/arka bilgisi de korunur.
-- SQL editöründe tek seferde çalıştır.

begin;

CREATE OR REPLACE FUNCTION public.list_decks(p_category text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'default'::text, p_category_sort_orders integer[] DEFAULT NULL::integer[], p_language_ids uuid[] DEFAULT NULL::uuid[], p_favorites_only boolean DEFAULT false, p_offset integer DEFAULT 0, p_limit integer DEFAULT NULL::integer)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with q as (
    select public.norm_search(p_search) as s, auth.uid() as uid,
           -- profilde kayıtlı uygulama dili (tr, en, ...); yoksa İngilizce
           coalesce(nullif((select split_part(lower(p.language), '-', 1) from public.profiles p where p.id = auth.uid()), ''), 'en') as lang
  )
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
    'decks_languages', coalesce((select jsonb_agg(jsonb_build_object('language_id', dl.language_id, 'side', dl.side)
                                                    order by case dl.side when 'front' then 0 when 'back' then 1 else 2 end)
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
    -- hazır desteler: 0 = kullanıcının dilinde, 1 = İngilizce, 2 = diğerleri
    -- (destenin ön ya da arka yüzü; kullanıcının dilinde deste yoksa İngilizceler en üstte)
    case when p_category = 'defaultDecks' then (
      select coalesce(min(case split_part(lower(l.language_code), '-', 1)
                            when q.lang then 0
                            when 'en' then 1
                            else 2 end), 2)
      from public.decks_languages dl3
      join public.languages l on l.id = dl3.language_id
      where dl3.deck_id = d.id
    ) end asc nulls last,
    -- hazır desteler her zaman, diğerleri A-Z seçilince alfabetik
    case when p_sort = 'az' or p_category = 'defaultDecks' then public.norm_search(d.name) end asc nulls last,
    case p_category
      when 'communityDecks' then d.shared_at
      when 'favorites' then fd.created_at
      else d.updated_at
    end desc nulls last,
    d.id desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(coalesce(p_limit, 500), 500)
$function$;


commit;
