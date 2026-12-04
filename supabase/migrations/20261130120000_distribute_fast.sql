-- "Bölümlere dağıt" (distribute_unassigned_evenly) tek komutta.
--
-- Eskisi atanmamış kartları tek tek dağıtıyordu: her kart için bölümlerin
-- kart sayılarını yeniden sayıp en az kartlı bölümü buluyor, sonra o kartı
-- güncelliyordu. Binlerce atanmamış kartta binlerce sayım + güncelleme:
-- saniyeler sürüyor, zaman aşımına uğrayabiliyordu.
--
-- Sonuç AYNI: kartlar eskiden yeniye sırayla, o an en az kartı olan bölüme
-- (eşitlikte en eski bölüme) gider. Bunu tek seferde hesaplamak için her
-- bölüme "sıradaki boş yerler" verilir (mevcut kart sayısı + 1, + 2, ...).
-- Bu yerler (doluluk, bölümün eskiliği) sırasına dizilince, tek tek
-- dağıtımın seçeceği sıranın aynısı çıkar; n'inci kart n'inci yere gider.
--
-- Yetki aynı: sadece deste sahibi. Ek olarak paylaşılmış destede çalışmaz
-- (paylaşımdayken bölüm / kart değişikliği yapılamıyor kuralı; uygulama
-- butonu zaten göstermiyordu).
--
-- İmza aynı; uygulamada değişiklik gerekmez.
-- SQL editöründe tek seferde çalıştır. Tekrar çalıştırılabilir.

begin;

create or replace function public.distribute_unassigned_evenly(p_deck uuid, p_chapters uuid[] default null::uuid[])
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_unassigned integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  if not exists (
    select 1 from public.decks
    where id = p_deck and user_id = v_uid and coalesce(is_shared, false) = false
  ) then
    raise exception 'Not allowed';
  end if;

  select count(*) into v_unassigned
  from public.cards
  where deck_id = p_deck and chapter_id is null;
  if v_unassigned = 0 then
    return;
  end if;

  with target_chapters as (
    -- the given chapters of this deck (all of them when none are given)
    select c.id, c.created_at,
           (select count(*) from public.cards cr where cr.deck_id = p_deck and cr.chapter_id = c.id) as card_count
    from public.chapters c
    where c.deck_id = p_deck
      and (p_chapters is null or array_length(p_chapters, 1) is null or c.id = any(p_chapters))
  ),
  slots as (
    -- the k-th free place of each chapter; ordered like the one-by-one
    -- "least cards first, oldest chapter on a tie" choice
    select tc.id as chapter_id,
           row_number() over (order by tc.card_count + g.k, tc.created_at, tc.id) as rn
    from target_chapters tc
    cross join generate_series(1, v_unassigned) as g(k)
  ),
  ordered_cards as (
    select ca.id, row_number() over (order by ca.created_at asc, ca.id asc) as rn
    from public.cards ca
    where ca.deck_id = p_deck and ca.chapter_id is null
  )
  update public.cards c
  set chapter_id = s.chapter_id
  from ordered_cards oc
  join slots s on s.rn = oc.rn
  where c.id = oc.id;
end;
$$;

revoke all on function public.distribute_unassigned_evenly(uuid, uuid[]) from public, anon;
grant execute on function public.distribute_unassigned_evenly(uuid, uuid[]) to authenticated;

commit;
