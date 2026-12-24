-- Bildirimler: deste seçimi, sayılar, ilk adım, çıkışta token (5 Aralık 2026).
-- SQL editöründe tek seferde çalıştır. Tek transaction. Tekrar çalıştırılabilir.
-- push_claim_due aynı imzayla yeniden tanımlanır; saat (yerel 20:00), günde en
-- fazla 1 bildirim, aralıklar, türlerin sırası ve metin seçimi aynen kalır.
--
-- Düzeltilenler:
--  * "Kart bekliyor" (tür 2): sayı tüm destelerin toplamıydı (ör. 880), deste
--    en çok bekleyen kartı olan desteydi (haftalardır açılmamış olabiliyordu).
--  * "Yarım deste" (tür 4): son 5 desteden %15–%99 olan en yenisi seçiliyordu;
--    en son deste aralık dışındaysa daha eski bir deste geliyordu.
--    → İkisi de artık "en son çalışılan deste"den bahseder: Çalıştığım
--      Desteler listesinin en üstündeki. Tür 2: o destede vadesi gelmiş en az
--      5 kart varsa, sayı o destenin. Tür 4: o deste %15–%99 ise.
--      Uymuyorsa o tür o gün atlanır, sıradaki uygun tür gider.
--  * Gizlenen, engellenen kullanıcıya ait ve artık açılamayan (paylaşımdan
--    kaldırılmış) desteler sayılmaz ve seçilmez.
--  * Hiç kart çalışmamış kullanıcıya "Öğrendiklerini unutma", "Kartların seni
--    özledi" gibi metinler gidiyordu. Artık ona yeni tür 6 ("ilk adım") gider;
--    zamanlaması "geri dön" (tür 5) ile aynı.
--  * Günlük hedef boşsa (null) kullanıcı hiç bildirim alamıyordu; artık 50.
--  * release_push_token: çıkış yapılınca uygulama bu telefonun token'ını
--    hesaptan kaldırır (çıkış yapmış telefona hatırlatma gitmesin).
--
-- Önce bunu çalıştır, hemen ardından send-push-notifications'ı deploy et
-- (tür 2 metinleri deste adını kullanıyor, tür 6 metinleri yeni).

begin;

create or replace function public.push_claim_due()
returns table (
  user_id uuid,
  token text,
  lang text,
  push_type smallint,
  variant smallint,
  streak integer,
  due_count integer,
  goal_left integer,
  deck_id uuid,
  deck_name text,
  deck_percent integer
)
language sql
volatile
security definer
set search_path to 'public'
as $$
  with tz as (select name from pg_timezone_names),
  cand as (
    select p.id, p.expo_push_token as token, p.timezone as tz, p.daily_goal, p.language,
           p.last_push_on, p.last_push_type, p.last_push_variant, p.created_at,
           (now() at time zone p.timezone)::date as today
    from public.profiles p
    join tz on tz.name = p.timezone
    where p.notifications_enabled
      and p.expo_push_token is not null
      and p.deleted_at is null
      and coalesce(p.is_active, true)
      and extract(hour from now() at time zone p.timezone) = 20
      and (p.last_push_on is null or p.last_push_on < (now() at time zone p.timezone)::date)
  ),
  facts as (
    select c.*,
           coalesce(td.swipes, 0) as today_swipes,
           coalesce(td.goal, c.daily_goal, 50) as today_goal,  -- hedef boşsa uygulamadaki varsayılan
           coalesce(st.len, 0) as streak,
           c.today - coalesce(ls.last_day, (c.created_at at time zone c.tz)::date) as idle_days,
           ls.last_day is null as never_studied,
           coalesce(lc.due, 0) as due_count,
           ld.deck_id as due_deck_id,
           case when lc.pct between 15 and 99 then ld.deck_id end as ip_deck_id,
           lc.pct as ip_percent,
           c.today - coalesce(c.last_push_on, date '2000-01-01') as days_since_push
    from cand c
    left join public.user_daily_activity td on td.user_id = c.id and td.day = c.today
    -- seri: dün biten, hedefin tutturulduğu ardışık günler
    left join lateral (
      with met as (
        select a.day from public.user_daily_activity a
        where a.user_id = c.id and a.swipes > 0 and a.swipes >= a.goal and a.day < c.today
      ),
      g as (select day, day - (row_number() over (order by day))::int as grp from met)
      select count(*)::int as len from g
      where grp = (select g2.grp from g g2 where g2.day = c.today - 1)
    ) st on true
    -- son çalışılan gün (yoksa hesabın açıldığı gün)
    left join lateral (
      select max(a.day) as last_day from public.user_daily_activity a
      where a.user_id = c.id and a.swipes > 0
    ) ls on true
    -- en son çalışılan deste: "Çalıştığım Desteler" listesinin en üstündeki.
    -- Gizlenen, engellenen kullanıcıya ait ve artık açılamayan desteler hariç.
    left join lateral (
      select ds.deck_id
      from public.decks_stats ds
      join public.decks d on d.id = ds.deck_id
      where ds.user_id = c.id
        and (d.user_id = c.id or coalesce(d.is_shared, false) or coalesce(d.is_admin_created, false))
        and not exists (select 1 from public.user_hidden_decks h where h.user_id = c.id and h.deck_id = d.id)
        and not exists (select 1 from public.blocked_users b where b.blocker_id = c.id and b.blocked_id = d.user_id)
      group by ds.deck_id
      order by max(ds.started_at) desc
      limit 1
    ) ld on true
    -- o destede: vadesi gelmiş kartlar (sola atılmış / ertelenmiş, süresi dolmuş)
    -- ve öğrenilme yüzdesi; şikayet edilen kartlar hariç
    left join lateral (
      select count(*) filter (where u.status <> 'learned' and u.next_review <= now())::int as due,
             case when count(*) = 0 then 0
                  else (100 * count(*) filter (where u.status = 'learned') / count(*))::int end as pct
      from public.cards k
      left join public.user_card_progress u on u.card_id = k.id and u.user_id = c.id
      where k.deck_id = ld.deck_id
        and not exists (select 1 from public.reports r
                        where r.reporter_id = c.id and r.report_type = 'card' and r.target_id = k.id)
    ) lc on ld.deck_id is not null
  ),
  options as (
    -- uygun türler; ord küçük olan seçilir
    select f.*, o.t, o.ord
    from facts f
    cross join lateral (values
      (3::smallint, 1, f.today_swipes > 0),
      (1::smallint, 2, f.today_swipes = 0 and f.streak > 0),
      -- 2 / 4 / 5 sırayla döner: dün giden türden sonraki gelir
      (2::smallint, 10 + (0 - coalesce(array_position(array[2,4,5], f.last_push_type::int) - 1, 2) + 2) % 3,
         f.today_swipes = 0 and f.idle_days <= 7 and f.due_count >= 5),
      (4::smallint, 10 + (1 - coalesce(array_position(array[2,4,5], f.last_push_type::int) - 1, 2) + 2) % 3,
         f.today_swipes = 0 and f.idle_days <= 7 and f.ip_deck_id is not null),
      (5::smallint, 10 + (2 - coalesce(array_position(array[2,4,5], f.last_push_type::int) - 1, 2) + 2) % 3,
         f.today_swipes = 0 and not f.never_studied and f.idle_days >= 3 and (
           f.idle_days <= 7
           or (f.idle_days <= 30 and f.days_since_push >= 2)
           or (f.idle_days <= 90 and f.days_since_push >= 7)
         )),
      -- hiç çalışmamış kullanıcı: "geri dön" yerine "ilk adım" (zamanlaması 5 ile aynı)
      (6::smallint, 12,
         f.today_swipes = 0 and f.never_studied and f.idle_days >= 3 and (
           f.idle_days <= 7
           or (f.idle_days <= 30 and f.days_since_push >= 2)
           or (f.idle_days <= 90 and f.days_since_push >= 7)
         ))
    ) as o(t, ord, ok)
    where o.ok
      and f.today_swipes < f.today_goal                      -- hedefini tamamlayana gitmez
  ),
  chosen as (
    select distinct on (o.id) o.*,
           (array[4, 4, 5, 4, 7, 3])[o.t] as n_variants
    from options o
    order by o.id, o.ord
  ),
  picked as (
    -- rastgele metin; aynı tür dün gittiyse dünkü metin atlanır
    select ch.*,
           case
             when ch.last_push_on = ch.today - 1 and ch.last_push_type = ch.t
                  and ch.last_push_variant between 1 and ch.n_variants
               then ((ch.last_push_variant - 1 + 1 + floor(random() * (ch.n_variants - 1))::int) % ch.n_variants + 1)::smallint
             else (floor(random() * ch.n_variants)::int + 1)::smallint
           end as v
    from chosen ch
  ),
  claimed as (
    update public.profiles p
       set last_push_on = pk.today, last_push_type = pk.t, last_push_variant = pk.v
      from picked pk
     where p.id = pk.id
    returning p.id
  )
  select pk.id,
         pk.token,
         case when pk.language like 'tr%' then 'tr'
              when pk.language is null and pk.tz = 'Europe/Istanbul' then 'tr'
              else 'en' end,
         pk.t,
         pk.v,
         pk.streak,
         pk.due_count,
         greatest(pk.today_goal - pk.today_swipes, 0),
         case pk.t when 2 then pk.due_deck_id when 4 then pk.ip_deck_id end,
         (select d.name from public.decks d
          where d.id = case pk.t when 2 then pk.due_deck_id when 4 then pk.ip_deck_id end),
         case when pk.t = 4 then pk.ip_percent end
  from picked pk
  join claimed cl on cl.id = pk.id
$$;

revoke all on function public.push_claim_due() from public, anon, authenticated;
grant execute on function public.push_claim_due() to service_role;

-- Çıkış: bu telefonun token'ı hesapta kayıtlıysa kaldırılır. Başka bir cihazın
-- token'ı kayıtlıysa dokunulmaz. (Uygulama token kolonunu okuyamadığı için,
-- karşılaştırma burada yapılır.)
create or replace function public.release_push_token(p_token text)
returns void
language sql
volatile
security definer
set search_path to 'public'
as $$
  update public.profiles
     set expo_push_token = null
   where id = auth.uid()
     and p_token is not null
     and expo_push_token = p_token
$$;

revoke all on function public.release_push_token(text) from public, anon;
grant execute on function public.release_push_token(text) to authenticated;

commit;
