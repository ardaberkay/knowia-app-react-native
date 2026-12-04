-- Zorunlu güncelleme: uygulamanın çalışabileceği en düşük sürüm.
--
-- Tek satırlık ayar tablosu, herkes okuyabilir (giriş yapmamış kullanıcı da;
-- kontrol giriş ekranından önce çalışıyor). Yazma kuralı yok: değeri sadece
-- panelden (Table Editor) ya da SQL editöründen değiştirirsin.
--
-- iOS ve Android ayrı: mağaza onayları farklı günlere düşebilir. Örneğin
-- 1.3.0 App Store'da yayındayken Google Play'de hâlâ incelemedeyse sadece
-- ios_min_version yükseltilir; yoksa Android'deki kullanıcı henüz mağazada
-- olmayan sürüme zorlanır.
--
-- Uygulamanın sürümü bu değerden küçükse kapatılamayan "Güncelleme gerekli"
-- uyarısı çıkar (tek buton → mağaza). '0.0.0' = kimse zorlanmaz (başlangıç).
-- Satır yoksa ya da internet yoksa kontrol hiçbir şey yapmaz.
--
-- Deneme: ios_min_version'ı geçici olarak '9.9.9' yap → uygulamayı kapatıp aç
-- → uyarı → değeri '0.0.0'a geri al.
--   update public.app_settings set ios_min_version = '9.9.9';
--   update public.app_settings set ios_min_version = '0.0.0';
--
-- SQL editöründe tek seferde çalıştır. Tekrar çalıştırılabilir (var olan
-- satırın değerlerine dokunmaz).

begin;

create table if not exists public.app_settings (
  id boolean primary key default true check (id),
  ios_min_version text not null default '0.0.0'
    check (ios_min_version ~ '^[0-9]+(\.[0-9]+){0,2}$'),
  android_min_version text not null default '0.0.0'
    check (android_min_version ~ '^[0-9]+(\.[0-9]+){0,2}$')
);

comment on table public.app_settings is
  'Tek satır. ios_min_version / android_min_version: bu sürümden eski uygulama güncellemeye zorlanır.';

alter table public.app_settings enable row level security;

drop policy if exists app_settings_select_all on public.app_settings;
create policy app_settings_select_all on public.app_settings
  for select to anon, authenticated
  using (true);

revoke all on table public.app_settings from anon, authenticated;
grant select on table public.app_settings to anon, authenticated;

insert into public.app_settings (id) values (true)
on conflict (id) do nothing;

commit;
