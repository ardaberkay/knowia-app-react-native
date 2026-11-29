-- 1.2.0 ortadan kalkınca temizlik.
--
-- ŞİMDİ ÇALIŞTIRMA. Ne zaman: 1.3.0 iki mağazada da yayında, 1.2.0'a
-- "güncelleme gerekli" OTA'sı gitmiş ve app_settings'te en düşük sürüm 1.3.0
-- yapılmış; üstüne birkaç gün geçmiş olmalı. Daha önce çalışırsa 1.2.0'da
-- kalanların profil ekranı, görsel yükleme ve deste kaydetmesi hata verir.
--
-- Ne yapıyor:
--   1) profiles.email artık API'den okunmuyor (her kullanıcının adresi
--      açıktı). 1.3.0 kendi e-postasını oturumdan alıyor. Trigger e-postayı
--      yazmaya devam ediyor; okuyan edge function'lar service role kullanıyor.
--      theme_preference ve notifications_enabled açık kalıyor (1.3.0 kendi
--      notifications_enabled'ını okuyor; theme_preference ileride light mode).
--   2) decks.is_started siliniyor: hiçbir sürüm okumuyor, sadece save_deck
--      yazıyordu. save_deck aynı imzayla, o kolon olmadan yeniden yazılıyor.
--   3) Storage yükleme kuralları: eski düz dosya adı istisnası kalkıyor,
--      sadece kendi klasörü ({userId}/…) kalıyor.
--
-- Panelde ayrıca (SQL değil): Project Settings → API Keys → legacy anon ve
-- service_role anahtarlarını kapat. Önce uygulamanın .env'i publishable
-- anahtarda olmalı. Kapattıktan sonra bildirim gönderimi ve hesap silme denenir.
--
-- SQL editöründe tek seferde çalıştır. İki ayrı transaction: 3. bölüm
-- (storage) "must be owner of table objects" hatası verirse ilk ikisi yine
-- uygulanmış olur; o zaman 3. bölümdeki iki kuralı panelden (Storage →
-- Policies) aynı koşulla düzenle. Tekrar çalıştırılabilir.

begin;

-- 1) e-posta
revoke select (email) on public.profiles from anon, authenticated;

-- 2) decks.is_started
create or replace function public.save_deck(
  p_deck_id uuid,
  p_name text,
  p_to_name text default null,
  p_description text default null,
  p_category_id uuid default null,
  p_language_ids uuid[] default null
)
returns uuid
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then
    raise exception 'name required' using errcode = '22023';
  end if;

  if p_deck_id is null then
    insert into public.decks (user_id, name, to_name, description, category_id,
                              is_shared, is_admin_created, card_count)
    values (auth.uid(), btrim(p_name), nullif(btrim(coalesce(p_to_name, '')), ''),
            nullif(btrim(coalesce(p_description, '')), ''), p_category_id,
            false, false, 0)
    returning id into v_id;
  else
    update public.decks
       set name = btrim(p_name),
           to_name = nullif(btrim(coalesce(p_to_name, '')), ''),
           description = nullif(btrim(coalesce(p_description, '')), ''),
           category_id = p_category_id,
           updated_at = now()
     where id = p_deck_id
    returning id into v_id;
    if v_id is null then
      raise exception 'deck not found' using errcode = 'P0002';
    end if;
    delete from public.decks_languages where deck_id = v_id;
  end if;

  if p_language_ids is not null and cardinality(p_language_ids) > 0 then
    insert into public.decks_languages (deck_id, language_id, side)
    select v_id, l.language_id, case when l.ord = 1 then 'front' else 'back' end
    from unnest(p_language_ids[1:2]) with ordinality as l(language_id, ord);
  end if;

  return v_id;
end;
$$;

revoke all on function public.save_deck(uuid, text, text, text, uuid, uuid[]) from public, anon;
grant execute on function public.save_deck(uuid, text, text, text, uuid, uuid[]) to authenticated;

alter table public.decks drop column if exists is_started;

commit;

-- 3) Storage: sadece kullanıcının kendi klasörü
begin;

drop policy if exists "images_insert_own_folder" on storage.objects;
create policy "images_insert_own_folder"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "avatars_insert_own_folder" on storage.objects;
create policy "avatars_insert_own_folder"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

commit;
