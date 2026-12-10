-- ─────────────────────────────────────────────────────────────
-- Ana ekran / kilit ekranı widget'ı için kart paketi.
-- Uygulama, kullanıcı uygulamadan çıkarken seçili destelerden en fazla
-- p_limit kart ister ve widget'a bırakır.
--
-- Öncelik (tier):
--   0 = tekrar zamanı gelmiş learning kartlar
--   1 = hiç çalışılmamış (new) kartlar
--   2 = diğer learning kartlar
-- Aynı tier içinde rastgele; p_recent içindeki kartlar (son gösterilenler)
-- kendi tier'larının sonuna atılır.
--
-- p_learned = true: sadece öğrenilmiş kartlar (kullanıcı "öğrenilmiş
-- kartlarla devam et" dediğinde), hepsi tier 3.
-- ─────────────────────────────────────────────────────────────
create or replace function public.widget_card_pack(
  p_deck_ids uuid[],
  p_recent uuid[] default '{}',
  p_learned boolean default false,
  p_limit integer default 50
)
returns table (
  id uuid,
  question text,
  answer text,
  example text,
  note text,
  deck_id uuid,
  deck_name text,
  tier integer
)
language sql
stable
security invoker
set search_path to 'public'
as $$
  select c.id, c.question, c.answer, c.example, c.note,
         d.id, d.name,
         case
           when p_learned then 3
           when ucp.status = 'learning' and ucp.next_review <= now() then 0
           when ucp.status is null then 1
           else 2
         end as tier
  from public.cards c
  join public.decks d on d.id = c.deck_id
  left join public.user_card_progress ucp
    on ucp.card_id = c.id and ucp.user_id = auth.uid()
  where c.deck_id = any(coalesce(p_deck_ids, '{}'))
    and coalesce(c.question, '') <> ''
    and (
      (p_learned and ucp.status = 'learned')
      or (not p_learned and coalesce(ucp.status, 'new') <> 'learned')
    )
    and not exists (
      select 1 from public.reports r
      where r.reporter_id = auth.uid() and r.report_type = 'card' and r.target_id = c.id
    )
  order by tier, (c.id = any(coalesce(p_recent, '{}'))), random()
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;

revoke all on function public.widget_card_pack(uuid[], uuid[], boolean, integer) from public, anon;
grant execute on function public.widget_card_pack(uuid[], uuid[], boolean, integer) to authenticated;
