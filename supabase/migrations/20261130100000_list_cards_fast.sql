-- Kart listeleri (list_cards) büyük destelerde hızlı.
--
-- Sorun: her sayfada destenin BÜTÜN kartları okunup sıralanıyordu, sonra
-- ilk 50'si dönüyordu. Sıralamanın başındaki search_rank(...) ifadesi (arama
-- yokken de) indeksin kullanılmasını engelliyordu. Ayrıca fonksiyon
-- "security invoker" olduğu için her kart satırında desteye erişim kuralları
-- (iki EXISTS) ve auth.uid() ayrı ayrı çalışıyordu. Binlerce kartlı destede
-- (ör. İngilizce A1-B2 Oxford) bu, liste açılışını belirgin şekilde
-- yavaşlatıyordu.
--
-- Çözüm:
--  - Arama yokken sıralama sadece "created_at desc, id desc": yeni indeksle
--    sadece istenen 50 satır okunur.
--  - Desteye erişim bir kez kontrol edilir (kendi destesi, paylaşılmış ya da
--    resmi deste; RLS'teki kuralın aynısı), sonra satırlar kontrolsüz okunur
--    (security definer). auth.uid() bir kez alınır.
--  - Arama varken eski sıralama aynen kalır (önce baştan eşleşenler).
--
-- İmza ve dönen kolonlar aynı; uygulamada değişiklik gerekmez.
-- SQL editöründe tek seferde çalıştır. Tekrar çalıştırılabilir.
--
-- İstersen önce/sonra ölç (kendi kullanıcı id'nle; auth.users'tan bakılır):
--   begin;
--   set local role authenticated;
--   select set_config('request.jwt.claims', json_build_object('sub', '<KULLANICI_ID>', 'role', 'authenticated')::text, true);
--   explain analyze select * from public.list_cards('df4bcf21-b514-492a-bf89-448ba7e2361c'::uuid, 'deck', null, null, null, 'original', 0, 50);
--   rollback;
-- Sondaki "Execution Time" satırına bak.

begin;

-- Deste ve bölüm listeleri için sıralamayla aynı yönde indeksler.
create index if not exists cards_deck_created_desc_idx
  on public.cards (deck_id, created_at desc, id desc);
create index if not exists cards_deck_chapter_created_desc_idx
  on public.cards (deck_id, chapter_id, created_at desc, id desc);

create or replace function public.list_cards(
  p_deck_id uuid,
  p_scope text default 'deck',
  p_chapter_id uuid default null,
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
  chapter_id uuid,
  status text,
  is_favorite boolean
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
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
        or strpos(public.norm_search(coalesce(c.question, '') || ' ' || coalesce(c.answer, '')), $5) > 0
      )
    order by %s
    offset $8
    limit $9
  $q$, v_order)
  using v_uid, p_deck_id, p_scope, p_chapter_id, v_s, p_sort, p_filter,
        greatest(coalesce(p_offset, 0), 0),
        least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;

revoke all on function public.list_cards(uuid, text, uuid, text, text, text, integer, integer) from public, anon;
grant execute on function public.list_cards(uuid, text, uuid, text, text, text, integer, integer) to authenticated;

commit;
