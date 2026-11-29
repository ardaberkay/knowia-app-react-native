-- RLS kurallarında auth.uid() → (select auth.uid())
--
-- Kuralın içindeki çıplak auth.uid() HER SATIR için yeniden çalışır (JWT'yi
-- okuyup ayrıştırır). (select auth.uid()) yazılınca Postgres onu sorgu başında
-- bir kez hesaplar ("initPlan"); sonuç aynı, büyük tablolarda belirgin hızlı.
-- Supabase Advisors → Performance → "Auth RLS Initialization Plan" uyarısı
-- bunu söylüyor. 27 Kasım dökümünde 47 kuralın 46'sı çıplak yazılmıştı.
--
-- Kurallar elle yeniden yazılmıyor: panelde sonradan değişmiş kural olabilir.
-- Bu blok veritabanındaki GÜNCEL kuralları (pg_policies) okur ve sadece
-- auth.uid() geçen yerleri sarar. Zaten sarılmış olanlara dokunmaz; kuralın
-- geri kalanı, rolü ve komutu aynı kalır. Sadece public şeması (storage
-- kuralları tek dosya yüklemede çalışıyor ve sahiplik hatası veriyor).
-- Tekrar çalıştırılabilir: ikinci çalıştırmada değişecek kural kalmaz.
--
-- İSTERSEN ÖNCE: değişecek kuralları gör (bu dosyadan önce, ayrı çalıştır)
--   select tablename, policyname, cmd, qual, with_check
--   from pg_policies
--   where schemaname = 'public'
--     and (coalesce(qual, '') || coalesce(with_check, ''))
--         ~ 'auth\.uid\(\)'
--   order by tablename, policyname;
--
-- SQL editöründe tek seferde çalıştır. Tek transaction: bir kural bile
-- yazılamazsa hiçbiri değişmez.

begin;

do $$
declare
  p record;
  v_wrapped constant text := '( SELECT auth.uid() AS uid)';
  v_mark constant text := '__KNOWIA_UID__';
  v_qual text;
  v_check text;
  v_sql text;
  v_changed integer := 0;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'auth\.uid\(\)'
  loop
    -- already wrapped ones → mark, bare ones → wrapped, marks → back
    v_qual := replace(replace(replace(p.qual, v_wrapped, v_mark), 'auth.uid()', v_wrapped), v_mark, v_wrapped);
    v_check := replace(replace(replace(p.with_check, v_wrapped, v_mark), 'auth.uid()', v_wrapped), v_mark, v_wrapped);

    if v_qual is not distinct from p.qual and v_check is not distinct from p.with_check then
      continue; -- nothing bare in this one
    end if;

    v_sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if p.qual is not null then
      v_sql := v_sql || format(' using (%s)', v_qual);
    end if;
    if p.with_check is not null then
      v_sql := v_sql || format(' with check (%s)', v_check);
    end if;

    execute v_sql;
    v_changed := v_changed + 1;
    raise notice 'updated: %.% "%"', p.schemaname, p.tablename, p.policyname;
  end loop;

  raise notice '% policies updated', v_changed;
end $$;

commit;

-- KONTROL (sonra): 0 satır dönmeli (çıplak auth.uid() kalmadı)
--   select tablename, policyname
--   from pg_policies
--   where schemaname = 'public'
--     and regexp_replace(coalesce(qual, '') || coalesce(with_check, ''),
--                        '\( SELECT auth\.uid\(\) AS uid\)', '', 'g') ~ 'auth\.uid\(\)';
