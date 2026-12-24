-- "Desteme ekle": hazır bir destenin kartlarını kullanıcının kendi destesine
-- kopyalar. Kart hakkından düşmez. Önce 20261224090000_wia.sql çalışmalı.
-- Kopya kart içeren deste toplulukta paylaşılamaz (decks.copied_from doluysa).
-- SQL editöründe tek seferde çalıştır. Tekrar çalıştırılabilir.

begin;

alter table public.decks
  add column if not exists copied_from uuid references public.decks (id) on delete set null,
  add column if not exists has_copied_cards boolean not null default false;

-- Kullanıcı bu iki alanı kendisi değiştiremez; kopya kartlı deste paylaşıma açılamaz.
create or replace function public.guard_copied_decks()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon')
     or coalesce(current_setting('knowia.copying_deck', true), '') = '1' then
    return new;  -- panel, SQL editörü, service role ve wia_copy_official
  end if;
  if tg_op = 'INSERT' then
    new.copied_from := null;
    new.has_copied_cards := false;
  else
    new.copied_from := old.copied_from;
    new.has_copied_cards := old.has_copied_cards;
  end if;
  if new.has_copied_cards and coalesce(new.is_shared, false) and not (tg_op = 'UPDATE' and coalesce(old.is_shared, false)) then
    raise exception 'copied_deck_not_shareable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_copied_decks on public.decks;
create trigger guard_copied_decks
  before insert or update on public.decks
  for each row execute function public.guard_copied_decks();

-- p_target null → hazır destenin adıyla yeni deste. Ücretsiz kullanıcı uzun
-- destelerin ilk free_official_chapters bölümünü alır; kısa desteler tam.
create or replace function public.wia_copy_official(p_source uuid, p_chapters integer[] default null, p_target uuid default null)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user uuid := auth.uid();
  v_src decks%rowtype;
  v_deck uuid := p_target;
  v_chapter uuid;
  v_ordinal integer;
  v_free integer;
  v_total integer;
  a record;
  ch record;
  v_at timestamptz := now();
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into a from _wia_allowance(v_user);
  if not a.enabled then raise exception 'not available' using errcode = '42501'; end if;
  select * into v_src from decks where id = p_source and is_admin_created;
  if not found then raise exception 'deck not found' using errcode = 'P0002'; end if;

  select free_official_chapters into v_free from wia_settings limit 1;
  select count(*) into v_total from chapters where deck_id = p_source;

  perform set_config('knowia.copying_deck', '1', true);

  if v_deck is null then
    insert into decks (user_id, name, to_name, description, category_id, is_shared, is_admin_created,
                       card_count, is_started, copied_from, has_copied_cards)
    values (v_user, v_src.name, v_src.to_name, v_src.description, v_src.category_id, false, false,
            0, false, p_source, true)
    returning id into v_deck;
    insert into decks_languages (deck_id, language_id, side)
    select v_deck, language_id, side from decks_languages where deck_id = p_source;
  else
    if not exists (select 1 from decks where id = v_deck and user_id = v_user and not is_admin_created) then
      raise exception 'deck not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from decks where id = v_deck and is_shared) then
      raise exception 'target_is_shared' using errcode = 'P0001';
    end if;
    update decks set has_copied_cards = true, copied_from = coalesce(copied_from, p_source) where id = v_deck;
  end if;

  select coalesce(max(ordinal), 0) into v_ordinal from chapters where deck_id = v_deck;

  for ch in
    select x.id, x.n, x.name from (
      select id, name, row_number() over (order by ordinal, created_at)::int as n from chapters where deck_id = p_source
    ) x
    where (p_chapters is null or cardinality(p_chapters) = 0 or x.n = any(p_chapters))
      and (a.is_plus or v_total <= v_free or x.n <= v_free)
    order by x.n
  loop
    v_ordinal := v_ordinal + 1;
    insert into chapters (deck_id, ordinal, name) values (v_deck, v_ordinal, ch.name) returning id into v_chapter;
    insert into cards (deck_id, chapter_id, question, answer, example, note, image, created_at)
    select v_deck, v_chapter, c.question, c.answer, c.example, c.note, c.image,
           v_at + (row_number() over (order by c.created_at, c.id) * interval '1 millisecond')
    from cards c where c.chapter_id = ch.id;
    v_at := v_at + interval '2 seconds';
  end loop;

  -- bölümsüz hazır deste: tamamı
  if v_total = 0 then
    insert into cards (deck_id, question, answer, example, note, image, created_at)
    select v_deck, c.question, c.answer, c.example, c.note, c.image,
           v_at + (row_number() over (order by c.created_at, c.id) * interval '1 millisecond')
    from cards c where c.deck_id = p_source;
  end if;

  perform set_config('knowia.copying_deck', '', true);
  return v_deck;
end;
$$;

revoke all on function public.guard_copied_decks() from public, anon, authenticated;
revoke all on function public.wia_copy_official(uuid, integer[], uuid) from public, anon;
grant execute on function public.wia_copy_official(uuid, integer[], uuid) to authenticated;

commit;
