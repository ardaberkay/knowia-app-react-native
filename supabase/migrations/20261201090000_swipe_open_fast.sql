-- Swipe açılışı: tek istek, daha ucuz kuyruk yazımı, doğru oturum sonu özeti.
--
-- 1) swipe_session_open (yeni): oturumu açar (swipe_session_start'ın kendisi
--    çağrılır), kuyruğa giren kart sayısını ve ilk kartları
--    (swipe_session_next_cards'ın kendisi) TEK cevapta döner. Uygulama açılışta
--    üç isteği art arda bekliyordu (aç → say → ilk kartlar); artık tek istek
--    gidiyor, deste ve favorilerle aynı anda. Eski fonksiyonlar 1.2.0 için
--    aynen duruyor; bu dosya çalışmadan önce uygulama eski yoldan açar.
--
-- 2) Kuyruk tablosu (swipe_session_queue):
--    - card_id yabancı anahtarı kalkar. Oturum açılırken eklenen HER satır için
--      kartı kontrol edip kart satırını kilitliyordu: "Tüm kartlar" + büyük
--      destede binlerce kontrol ve kilit; aynı resmi desteyi çalışan herkes de
--      aynı kart satırlarını kilitliyordu. Satırlar zaten o destenin
--      kartlarından seçiliyor. Oturum sırasında silinen bir kartın satırı
--      gösterilmez (kartlar inner join ile okunuyor), oturum bitince ya da
--      saatlik temizlikte silinir. user_id anahtarı (hesap silinince
--      temizlik) kalıyor.
--    - idx_swipe_session_queue_last_activity kalkar: sadece saatlik temizlik
--      ve panel kullanıyordu (64 kez), ama her eklenen satırda güncelleniyordu.
--      idx_swipe_session_queue_user_session çok kullanıldığı için kalıyor.
--    - (session_id, sort_key, id) index'i eklenir: sıradaki kartlar oturumun
--      bütün kuyruğu okunup sıralanmadan, sırayla okunur.
--
-- 3) Sağa kaydırılan kartın kuyruk satırı artık silinmez, oturumun kalanında
--    gizlenir. Oturum sonu özeti kuyruktan sayıyordu; satır silindiği için
--    "öğrenildi" sayısı neredeyse hep 0 çıkıyor, başlık hep "İyi gidiyorsun"
--    oluyordu. Geri alma zaten "satır varsa güncelle, yoksa ekle" yapıyor,
--    değişmesi gerekmiyor. Gizli satır sıradaki kartlarda, tekrar
--    yerleştirmede ve aradaki kart sayısında zaten sayılmıyor.
--    Özet (swipe_session_summary) artık sadece bu oturumda kaydırılan
--    kartları sayar ve satır başına RLS yerine tek kullanıcı filtresiyle
--    (security definer) çalışır.
--
-- Değişmeyenler: kart sırası, tekrar olasılıkları ve mesafesi (K1/K2), skip,
-- undo sınırı, yakında vakti gelecek kartlar, şikayet edilen kartlar.
-- Mevcut RPC imzaları aynı. SQL editöründe tek seferde çalıştır. Tek
-- transaction. Tekrar çalıştırılabilir.

begin;

-- ─────────────────────────────────────────────────────────────
-- 2) Kuyruk tablosu: yabancı anahtar, index'ler
-- ─────────────────────────────────────────────────────────────
alter table public.swipe_session_queue drop constraint if exists swipe_session_queue_card_id_fkey;
drop index if exists public.idx_swipe_session_queue_last_activity;
create index if not exists swipe_session_queue_session_order_idx
  on public.swipe_session_queue (session_id, sort_key, id);

-- ─────────────────────────────────────────────────────────────
-- 3) Swipe kaydı: 20261128090000_faz2_swipe_sessions.sql'deki fonksiyonun
--    aynısı; tek fark sağa kaydırmada satırın silinmeyip gizlenmesi.
-- ─────────────────────────────────────────────────────────────
create or replace function public.swipe_session_record_swipe(p_session_id uuid, p_card_id uuid, p_direction text, p_skip_minutes integer default null::integer)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user_id uuid := auth.uid();
  v_cfg public.swipe_config%rowtype;
  v_progress public.user_card_progress%rowtype;
  v_queue public.swipe_session_queue%rowtype;
  v_next_review timestamptz;
  v_day date;
  v_learned integer;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;
  if p_direction not in ('left', 'right', 'skip') then
    raise exception 'Invalid direction';
  end if;
  if p_direction = 'skip' and (p_skip_minutes is null or p_skip_minutes < 1 or p_skip_minutes > 10080) then
    raise exception 'Skip minutes must be between 1 and 10080';
  end if;

  select * into v_cfg from public.swipe_config where id;

  select * into v_queue
  from public.swipe_session_queue
  where session_id = p_session_id and user_id = v_user_id and card_id = p_card_id
  limit 1;
  if not found then
    raise exception 'Queue item not found';
  end if;

  select * into v_progress
  from public.user_card_progress
  where user_id = v_user_id and card_id = p_card_id
  limit 1;

  v_day := public._activity_today(v_user_id);
  v_learned := case
    when p_direction = 'right' and coalesce(v_progress.status, '') <> 'learned' then 1
    else 0
  end;

  insert into public.swipe_session_undo_stack (session_id, user_id, snapshot)
  values (
    p_session_id,
    v_user_id,
    jsonb_build_object(
      'type', 'record_swipe',
      'card_id', p_card_id,
      'direction', p_direction,
      'prev_user_card_progress', to_jsonb(v_progress),
      'prev_queue_row', jsonb_build_object(
        'sort_key', v_queue.sort_key,
        'probability_tier', v_queue.probability_tier,
        'hide_for_rest_of_session', v_queue.hide_for_rest_of_session,
        'tier2_decision_applied', v_queue.tier2_decision_applied,
        'tier2_move', v_queue.tier2_move
      ),
      'activity_day', v_day,
      'activity_learned', v_learned
    )
  );

  -- Undo sınırı: bu oturumda en yeni undo_limit kayıt kalır
  delete from public.swipe_session_undo_stack u
  where u.session_id = p_session_id
    and u.user_id = v_user_id
    and u.id not in (
      select u2.id from public.swipe_session_undo_stack u2
      where u2.session_id = p_session_id and u2.user_id = v_user_id
      order by u2.id desc
      limit v_cfg.undo_limit
    );

  if p_direction = 'left' then
    v_next_review := now() + make_interval(secs => v_cfg.left_delay_seconds);

    insert into public.user_card_progress (user_id, card_id, status, next_review)
    values (v_user_id, p_card_id, 'learning', v_next_review)
    on conflict (user_id, card_id)
    do update set status = 'learning', next_review = excluded.next_review;

    update public.swipe_session_queue
    set probability_tier = least(probability_tier + 1, 3),
        tier2_decision_applied = false,
        tier2_move = null,
        last_activity_at = now()
    where id = v_queue.id;

  elsif p_direction = 'right' then
    insert into public.user_card_progress (user_id, card_id, status, next_review)
    values (v_user_id, p_card_id, 'learned', null)
    on conflict (user_id, card_id)
    do update set status = 'learned', next_review = null;

    -- The row stays, hidden for the rest of the session, so the end-of-session
    -- summary can count the card (it used to be deleted here).
    update public.swipe_session_queue
    set hide_for_rest_of_session = true,
        last_activity_at = now()
    where id = v_queue.id;

  else -- skip
    v_next_review := now() + make_interval(mins => p_skip_minutes);

    insert into public.user_card_progress (user_id, card_id, status, next_review)
    values (v_user_id, p_card_id, 'learning', v_next_review)
    on conflict (user_id, card_id)
    do update set next_review = excluded.next_review;

    update public.swipe_session_queue
    set hide_for_rest_of_session = true,
        last_activity_at = now()
    where id = v_queue.id;
  end if;

  perform public._touch_swipe_session(p_session_id, v_user_id);
  perform public._bump_daily_activity(v_user_id, v_day, 1, v_learned);
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- 3) Oturum sonu özeti: sadece bu oturumda kaydırılan kartlar.
--    Sağ ve skip satırı gizler, sol tier'ı artırır; hiç kaydırılmamış satır
--    tier 0 ve görünür kalır (geri alınan kaydırma da satırı buna döndürür).
-- ─────────────────────────────────────────────────────────────
create or replace function public.swipe_session_summary(p_session_id uuid)
returns table (
  studied integer,
  learned integer,
  learning integer,
  next_review_at timestamptz,
  next_review_count integer
)
language sql
stable
security definer
set search_path to 'public'
as $$
  with cards as (
    select distinct q.card_id
    from public.swipe_session_queue q
    where q.session_id = p_session_id
      and q.user_id = auth.uid()
      and (q.hide_for_rest_of_session or q.probability_tier > 0)
  ),
  prog as (
    select u.status, u.next_review
    from cards c
    left join public.user_card_progress u on u.card_id = c.card_id and u.user_id = auth.uid()
  ),
  nxt as (
    select min(next_review) as at from prog
    where status = 'learning' and next_review > now()
  )
  select (select count(*)::int from cards),
         (select count(*)::int from prog where status = 'learned'),
         (select count(*)::int from prog where status = 'learning'),
         (select at from nxt),
         (select count(*)::int from prog, nxt where prog.status = 'learning' and prog.next_review = nxt.at)
$$;

revoke all on function public.swipe_session_summary(uuid) from public, anon;
grant execute on function public.swipe_session_summary(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 1) Tek istekte açılış
-- ─────────────────────────────────────────────────────────────
create or replace function public.swipe_session_open(
  p_deck_id uuid,
  p_chapter_id uuid default null::uuid,
  p_unassigned_only boolean default false,
  p_limit integer default 20
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid;
  v_count integer;
  v_cards jsonb;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  -- the same start as before: access check, one open session, the queue
  v_session_id := public.swipe_session_start(p_deck_id, p_chapter_id, p_unassigned_only);

  select count(*)::int into v_count
  from public.swipe_session_queue
  where session_id = v_session_id and user_id = v_user_id;

  -- the same first page the app asked for separately before
  select coalesce(jsonb_agg(to_jsonb(n) order by n.sort_key, n.queue_id), '[]'::jsonb)
  into v_cards
  from public.swipe_session_next_cards(
    v_session_id, null, null, null, null,
    least(greatest(coalesce(p_limit, 20), 1), 100)
  ) n;

  return jsonb_build_object(
    'session_id', v_session_id,
    'target_count', v_count,
    'cards', v_cards
  );
end;
$$;

revoke all on function public.swipe_session_open(uuid, uuid, boolean, integer) from public, anon;
grant execute on function public.swipe_session_open(uuid, uuid, boolean, integer) to authenticated;

analyze public.swipe_session_queue;

commit;

-- KONTROL (isteğe bağlı):
-- select indexname from pg_indexes where tablename = 'swipe_session_queue';
--   → swipe_session_queue_pkey, swipe_session_queue_session_card_unique,
--     idx_swipe_session_queue_user_session, swipe_session_queue_session_order_idx
-- select conname from pg_constraint where conrelid = 'public.swipe_session_queue'::regclass and contype = 'f';
--   → sadece swipe_session_queue_user_id_fkey
