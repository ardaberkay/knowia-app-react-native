-- Swipe oturumu: zamanı 1 dakika içinde gelecek kartlar da oturuma girer.
--
-- Sola kaydırılan kartın tekrarı "şimdi + left_delay_seconds" (60 sn). Kullanıcı
-- kartı kaydırıp ekrandan çıkar ve bu süre dolmadan geri girerse, kart yeni
-- oturuma girmiyordu (sadece zamanı gelmiş kartlar alınıyordu) ve bir sonraki
-- oturumu bekliyordu. Artık oturum açılırken zamanı left_delay_seconds içinde
-- gelecek "öğreniliyor" kartlar da kuyruğa alınır ve gösterilir.
-- Skip edilen kartlar (en az 10 dk) bundan etkilenmez.
--
-- Ayrıca kullanıcının şikayet ettiği kartlar oturuma alınmaz. Listelerde,
-- aramada, ilerleme sayılarında (card_progress_counts) ve bildirimlerde zaten
-- gizliydiler; swipe oturumu onları göstermeye devam ediyordu.
--
-- RPC imzaları aynı; uygulama tarafında değişiklik gerekmez.
-- SQL editöründe tek seferde çalıştır. Tek transaction. Tekrar çalıştırılabilir.

begin;

create or replace function public.swipe_session_start(p_deck_id uuid, p_chapter_id uuid default null::uuid, p_unassigned_only boolean default false)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_session_id uuid := gen_random_uuid();
  v_user_id uuid := auth.uid();
  v_grace interval;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  -- Sadece kendi destesi, paylaşılmış ya da resmi deste
  if not exists (
    select 1 from public.decks d
    where d.id = p_deck_id
      and (d.user_id = v_user_id or d.is_shared = true or d.is_admin_created = true)
  ) then
    raise exception 'Deck not accessible';
  end if;

  -- Tek açık oturum: önceki oturumların satırları gider
  delete from public.swipe_session_undo_stack where user_id = v_user_id;
  delete from public.swipe_session_queue where user_id = v_user_id;
  delete from public.swipe_sessions where user_id = v_user_id;

  -- A card swiped left just before leaving the screen is due again within the
  -- left delay; it is taken into this session too instead of waiting for the next.
  select make_interval(secs => left_delay_seconds) into v_grace from public.swipe_config where id;
  v_grace := coalesce(v_grace, interval '0');

  insert into public.swipe_sessions (session_id, user_id, deck_id, chapter_id, unassigned_only)
  values (v_session_id, v_user_id, p_deck_id, p_chapter_id, coalesce(p_unassigned_only, false));

  insert into public.swipe_session_queue (
    session_id, user_id, card_id, sort_key, probability_tier,
    hide_for_rest_of_session, tier2_decision_applied, tier2_move, last_activity_at
  )
  select
    v_session_id,
    v_user_id,
    eligible.card_id,
    row_number() over (order by eligible.random_order) * 1000,
    0, false, false, null, now()
  from (
    select c.id as card_id, random() as random_order
    from public.cards c
    left join public.user_card_progress ucp
      on ucp.card_id = c.id and ucp.user_id = v_user_id
    where c.deck_id = p_deck_id
      and (
        case
          when p_chapter_id is not null then c.chapter_id = p_chapter_id
          when p_unassigned_only then c.chapter_id is null
          else true
        end
      )
      and (
        ucp.id is null
        or (ucp.status != 'learned' and ucp.next_review <= now() + v_grace)
      )
      -- cards the user reported are hidden everywhere else (lists, search,
      -- progress counts, push); the session leaves them out too
      and not exists (
        select 1 from public.reports rp
        where rp.reporter_id = v_user_id and rp.report_type = 'card' and rp.target_id = c.id
      )
  ) eligible;

  return v_session_id;
end;
$$;

create or replace function public.swipe_session_next_cards(
  p_session_id uuid,
  p_after_sort_key numeric default null::numeric,
  p_after_queue_id bigint default null::bigint,
  p_current_sort_key numeric default null::numeric,
  p_current_queue_id bigint default null::bigint,
  p_limit integer default 50
)
returns table(queue_id bigint, sort_key numeric, card_id uuid, question text, answer text, image text, example text, note text, chapter_id uuid, status text, next_review timestamp with time zone)
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user_id uuid := auth.uid();
  v_current_sort_key numeric := coalesce(p_current_sort_key, 0);
  v_cfg public.swipe_config%rowtype;
  r record;
  v_prob numeric;
  v_prev_sort_key numeric;
  v_prev_queue_id bigint;
  v_next_sort_key numeric;
  v_new_sort_key numeric;
  v_reinserted_queue_ids bigint[] := '{}';
  v_grace interval;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_cfg from public.swipe_config where id;
  v_grace := make_interval(secs => coalesce(v_cfg.left_delay_seconds, 0));
  perform public._touch_swipe_session(p_session_id, v_user_id);

  for r in
    select q.id, q.probability_tier
    from public.swipe_session_queue q
    join public.user_card_progress ucp
      on ucp.card_id = q.card_id and ucp.user_id = v_user_id
    where q.session_id = p_session_id
      and q.user_id = v_user_id
      and p_current_sort_key is not null
      and q.hide_for_rest_of_session = false
      and q.tier2_decision_applied = false
      and q.probability_tier in (1, 2)
      and ucp.status != 'learned'
      and ucp.next_review <= now()
      and (
        q.sort_key < v_current_sort_key
        or (q.sort_key = v_current_sort_key and q.id <= coalesce(p_current_queue_id, 0))
      )
  loop
    v_prob := case when r.probability_tier = 1 then v_cfg.tier1_probability else v_cfg.tier2_probability end;

    if random() >= v_prob then
      update public.swipe_session_queue q
      set hide_for_rest_of_session = true,
          tier2_decision_applied = true,
          tier2_move = false,
          last_activity_at = now()
      where q.id = r.id and q.user_id = v_user_id;
      continue;
    end if;

    v_prev_sort_key := null;
    v_prev_queue_id := null;
    v_next_sort_key := null;

    -- Aktif kartın ilerisindeki görünür kartlar; k = aradaki kart sayısı - 1
    select base.sort_key, base.id
    into v_prev_sort_key, v_prev_queue_id
    from (
      select q2.sort_key, q2.id,
             row_number() over (order by q2.sort_key, q2.id) - 1 as k
      from public.swipe_session_queue q2
      where q2.session_id = p_session_id
        and q2.user_id = v_user_id
        and q2.id <> r.id
        and q2.hide_for_rest_of_session = false
        and q2.probability_tier < 3
        and (
          q2.sort_key > v_current_sort_key
          or (q2.sort_key = v_current_sort_key and q2.id > coalesce(p_current_queue_id, 0))
        )
    ) base
    where base.k >= v_cfg.min_gap - 1
      and (v_cfg.max_gap is null or base.k <= v_cfg.max_gap - 1)
    order by random()
    limit 1;

    if v_prev_sort_key is null then
      select coalesce(max(q.sort_key), 0) + 1000
      into v_new_sort_key
      from public.swipe_session_queue q
      where q.session_id = p_session_id and q.user_id = v_user_id;
    else
      select q3.sort_key
      into v_next_sort_key
      from public.swipe_session_queue q3
      where q3.session_id = p_session_id
        and q3.user_id = v_user_id
        and q3.id <> r.id
        and (q3.sort_key > v_prev_sort_key or (q3.sort_key = v_prev_sort_key and q3.id > v_prev_queue_id))
      order by q3.sort_key asc, q3.id asc
      limit 1;

      v_new_sort_key := case
        when v_next_sort_key is null then v_prev_sort_key + 1000
        else (v_prev_sort_key + v_next_sort_key) / 2
      end;
    end if;

    update public.swipe_session_queue q
    set sort_key = v_new_sort_key,
        tier2_decision_applied = true,
        tier2_move = true,
        last_activity_at = now()
    where q.id = r.id and q.user_id = v_user_id;

    v_reinserted_queue_ids := array_append(v_reinserted_queue_ids, r.id);
  end loop;

  return query
  with visible_cards as (
    select
      q.id as queue_id,
      q.sort_key,
      c.id as card_id,
      c.question,
      c.answer,
      c.image,
      c.example,
      c.note,
      c.chapter_id,
      coalesce(ucp.status, 'new') as status,
      ucp.next_review
    from public.swipe_session_queue q
    join public.cards c on c.id = q.card_id
    left join public.user_card_progress ucp
      on ucp.card_id = c.id and ucp.user_id = v_user_id
    where q.session_id = p_session_id
      and q.user_id = v_user_id
      and q.hide_for_rest_of_session = false
      and q.probability_tier < 3
      -- The grace is only for rows not swiped left in this session yet
      -- (probability_tier 0): the near-due cards taken in at the start. A card
      -- swiped left here (tier 1+) must really be due, as before, so the left
      -- delay and the reinsert rules stay exactly the same.
      and (ucp.id is null or (ucp.status != 'learned' and ucp.next_review <= now()
        + case when q.probability_tier = 0 then v_grace else interval '0' end))
      and (
        q.id = any(v_reinserted_queue_ids)
        or p_after_sort_key is null
        or q.sort_key > p_after_sort_key
        or (q.sort_key = p_after_sort_key and q.id > coalesce(p_after_queue_id, 0))
      )
  )
  select vc.queue_id, vc.sort_key, vc.card_id, vc.question, vc.answer, vc.image,
         vc.example, vc.note, vc.chapter_id, vc.status, vc.next_review
  from visible_cards vc
  order by vc.sort_key asc, vc.queue_id asc
  limit p_limit;
end;
$$;

commit;
