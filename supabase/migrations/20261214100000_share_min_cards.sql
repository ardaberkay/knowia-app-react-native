-- Bir deste toplulukta ancak en az 10 kartı varsa paylaşılabilir.
-- Uygulama da aynı sınırı gösterir (DeckDetailScreen, SHARE_MIN_CARDS).
-- Sadece paylaşıma AÇILIRKEN bakılır: zaten paylaşılmış bir destede ad,
-- açıklama vb. güncellemeler engellenmez. Paylaşımı kapatmak her zaman serbest.
-- Panel, SQL editörü ve service role etkilenmez; resmi (is_admin_created)
-- desteler de muaf.
-- Yeni fonksiyon ve yeni trigger: var olan hiçbir fonksiyonun yerine geçmez.
-- SQL editöründe tek seferde çalıştır.

begin;

create or replace function public.enforce_min_cards_to_share()
returns trigger
language plpgsql
set search_path to 'public'
as $$
declare
  v_cards integer;
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;  -- panel, SQL editörü, service role
  end if;
  if not coalesce(new.is_shared, false) or coalesce(new.is_admin_created, false) then
    return new;
  end if;
  if tg_op = 'UPDATE' and coalesce(old.is_shared, false) then
    return new;  -- zaten paylaşılmıştı, sadece başka alanlar değişiyor
  end if;

  select count(*) into v_cards from cards where deck_id = new.id;
  if v_cards < 10 then
    raise exception 'min_cards_to_share: deck has % cards, needs 10', v_cards
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_min_cards_to_share on public.decks;
create trigger enforce_min_cards_to_share
  before insert or update of is_shared on public.decks
  for each row execute function public.enforce_min_cards_to_share();

-- Şu an paylaşılmış olup 10'dan az kartı olan desteler paylaşımdan kaldırılır
-- (tek seferlik). Sahipleri 10 karta tamamlayıp yeniden paylaşabilir.
update public.decks d
   set is_shared = false,
       updated_at = now()
 where d.is_shared
   and not coalesce(d.is_admin_created, false)
   and (select count(*) from public.cards c where c.deck_id = d.id) < 10;

commit;
