import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { View, StyleSheet, TouchableOpacity, Pressable, Animated } from 'react-native';
import { Image } from '../../components/ui/AppImage';
import { Text } from '../../components/ui/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { useTheme } from '../../theme/theme';
import { typography, fontSizes, fonts } from '../../theme/typography';
import {
  getCurrentUserProfile,
  getActivitySummary,
  peekActivitySummary,
  DEFAULT_DAILY_GOAL,
} from '../../services/ProfileService';
import { STREAK_DAYS, FLAME_RATIO, streakFlame } from '../../services/StreakService';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../../contexts/AuthContext';
import { cacheProfile, getCachedProfile } from '../../services/CacheService';
import { useTranslation } from 'react-i18next';
import { triggerHaptic } from '../../lib/hapticManager';
import { useListBottomInset, useTabScrollToTop } from '../../components/ui/TabBarInset';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import {
  getWidgetDecks,
  peekWidgetDecks,
  getWidgetSettings,
  getWidgetPreviewCard,
  peekWidgetSettings,
  peekWidgetPreviewCard,
  sampleWidgetCard,
  subscribeWidgetChanges,
} from '../../services/WidgetService';
import { WidgetThumb } from '../../components/ui/WidgetPreview';
import { getLibrarySummary, peekLibrarySummary } from '../../services/DeckService';
import TopGlow from '../../components/ui/TopGlow';
import StreakWeek from '../../components/streak/StreakWeek';
import { StreakMedalRow } from '../../components/streak/StreakMedals';

const APP_VERSION = Constants.expoConfig?.version ?? '';

/**
 * Menu rows in an iOS-style inset grouped card (used by Profile and its
 * Account / Settings / Info pages): no border, continuous corners, hairline
 * separators inset to where the text starts, grey highlight while pressed.
 * item: { label, icon?, right?, onPress?, chevron? }; icon is an ICONS entry
 * (theme/icons.js), always drawn bold so the column of row icons matches.
 */
export function ProfileMenuCard({ items, colors }) {
  return (
    <View style={[menuStyles.card, { backgroundColor: colors.cardBackground }]}>
      {items.map((item, index) => (
        <Pressable
          key={item.key || item.label}
          onPress={item.onPress}
          disabled={!item.onPress}
          style={({ pressed }) => [
            menuStyles.row,
            pressed && item.onPress ? { backgroundColor: 'rgba(150, 150, 150, 0.18)' } : null,
          ]}
        >
          {index > 0 ? (
            <View
              pointerEvents="none"
              style={[
                menuStyles.separator,
                { left: item.icon ? MENU_TEXT_INSET : MENU_SIDE_PADDING, backgroundColor: colors.border },
              ]}
            />
          ) : null}
          {item.icon ? (
            <PhosphorIcon icon={item.icon} weight="bold" size={20} color={item.iconColor || colors.buttonColor} />
          ) : null}
          <Text style={[typography.styles.body, { color: item.labelColor || colors.text, flex: 1 }]} numberOfLines={1}>
            {item.label}
          </Text>
          {item.right ?? null}
          {item.chevron ? (
            <PhosphorIcon icon={ICONS.chevronRight} size={18} color={colors.muted} />
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

const MENU_SIDE_PADDING = 16;
// Side padding + 20 icon + 12 gap: separators start where the label starts.
const MENU_TEXT_INSET = MENU_SIDE_PADDING + 20 + 12;

export const menuStyles = StyleSheet.create({
  card: {
    borderRadius: 26,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: MENU_SIDE_PADDING,
    minHeight: 50,
    paddingVertical: 10,
  },
  separator: {
    position: 'absolute',
    top: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
  },
  sectionTitle: {
    marginTop: 22,
    marginBottom: 8,
    marginLeft: 4,
  },
});

// ─── Screen ───

export default function ProfileScreen() {
  const { colors, isDarkMode } = useTheme();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const listBottomInset = useListBottomInset();
  const { session } = useAuth();
  const authUserId = session?.user?.id;
  const { t, i18n } = useTranslation();

  // Profile (cache first, then fresh in the background).
  const [profile, setProfile] = useState(null);
  const loadProfile = useCallback(async (useCache = true) => {
    if (!authUserId) return;
    try {
      if (useCache) {
        const cached = await getCachedProfile(authUserId);
        if (cached) setProfile(cached);
      }
      const fresh = await getCurrentUserProfile(authUserId);
      setProfile(fresh);
      await cacheProfile(authUserId, fresh);
    } catch (e) {
      console.error('Error loading profile:', e);
    }
  }, [authUserId]);
  useEffect(() => { loadProfile(true); }, [loadProfile]);

  // Study activity (the streak card; the same year of days as the Streak page,
  // so opening it shows the calendar at once). Cached; refetched when a study
  // session ends or the day changes (see ProfileService). On focus the profile
  // is reloaded only if editing it cleared its cache.
  // Last loaded summary shows on the first frame (no 0 → real number flash);
  // the tab also loads it on mount, before it is first opened.
  const [activity, setActivity] = useState(() => peekActivitySummary(authUserId, STREAK_DAYS));
  useEffect(() => {
    if (!authUserId) return undefined;
    let active = true;
    getActivitySummary(authUserId, { days: STREAK_DAYS }).then((summary) => {
      if (active && summary) setActivity(summary);
    });
    return () => { active = false; };
  }, [authUserId]);
  useFocusEffect(
    useCallback(() => {
      if (!authUserId) return undefined;
      let active = true;
      getActivitySummary(authUserId, { days: STREAK_DAYS }).then((summary) => {
        if (active && summary) setActivity(summary);
      });
      // EditProfile writes the saved profile to this cache, so showing it on
      // focus picks up a new photo/username without a network request.
      getCachedProfile(authUserId).then((cached) => {
        if (!active) return;
        if (cached) setProfile(cached);
        else loadProfile(false);
      });
      return () => { active = false; };
    }, [authUserId, loadProfile])
  );

  // Own decks (the first of the numbers under the name).
  const [deckCount, setDeckCount] = useState(() => peekLibrarySummary(authUserId)?.myDecks ?? 0);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      getLibrarySummary(authUserId)
        .then((summary) => { if (active && summary) setDeckCount(summary.myDecks); })
        .catch(() => {});
      return () => { active = false; };
    }, [authUserId])
  );

  // Widget section: the widget's current card (or an example) in the chosen style.
  const [widgetCard, setWidgetCard] = useState(() => peekWidgetPreviewCard());
  const [widgetMode, setWidgetMode] = useState(() => peekWidgetSettings(authUserId)?.mode || 'open');
  const [widgetColor, setWidgetColor] = useState(() => peekWidgetSettings(authUserId)?.color || 'dark');
  const [widgetDeckCount, setWidgetDeckCount] = useState(() => peekWidgetDecks(authUserId)?.length ?? 0);
  useEffect(() => {
    if (!authUserId) return undefined;
    let alive = true;
    const load = () => Promise.all([
      getWidgetPreviewCard(authUserId),
      getWidgetSettings(authUserId),
      getWidgetDecks(authUserId),
    ]).then(([card, settings, decks]) => {
      if (!alive) return;
      setWidgetCard(card);
      setWidgetMode(settings.mode);
      setWidgetColor(settings.color);
      setWidgetDeckCount(decks.length);
    });
    load();
    const unsubscribe = subscribeWidgetChanges(load);
    return () => { alive = false; unsubscribe(); };
  }, [authUserId]);

  const dailyGoal = activity?.daily_goal ?? DEFAULT_DAILY_GOAL;
  const todaySwipes = activity?.today_swipes ?? 0;
  const streak = activity?.current_streak ?? 0;
  const bestStreak = activity?.best_streak ?? 0;
  const flame = streakFlame(streak);

  const stats = [
    {
      key: 'decks',
      value: String(deckCount),
      label: t('profile.activity.decks', 'Deste'),
    },
    {
      key: 'studied',
      value: String(activity?.total_swipes ?? 0),
      label: t('profile.activity.studied', 'Çalışılan'),
    },
    {
      key: 'learned',
      value: String(activity?.total_learned ?? 0),
      label: t('profile.activity.learned', 'Öğrenilen'),
    },
  ];

  // Scroll offset (native) -> glow opacity: full at rest and while pulling
  // down, gone after ~180pt of scrolling up.
  const scrollViewRef = useRef(null);
  useTabScrollToTop(scrollViewRef);
  const scrollY = useRef(new Animated.Value(0)).current;
  const handleScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }),
    [scrollY]
  );
  const glowOpacity = useMemo(
    () => scrollY.interpolate({ inputRange: [0, 180], outputRange: [1, 0], extrapolate: 'clamp' }),
    [scrollY]
  );


  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* The glow is fixed to the screen, behind the scroll view: pulling the
          page down leaves no unlit gap above it, and it fades out as the page
          scrolls up (native-driven opacity). */}
      <TopGlow
        id="profileTopGlow"
        color={colors.buttonColor}
        strength={isDarkMode ? 0.18 : 0.1} // same as Discover / Library
        height={insets.top + 210}
        opacity={glowOpacity}
      />
      <Animated.ScrollView
        ref={scrollViewRef}
        contentContainerStyle={{ paddingBottom: listBottomInset }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={handleScroll}
      >
        <View style={[styles.header, { paddingTop: insets.top + 20 }]}>
          <View style={styles.identity}>
            <Image
              source={profile?.image_url ? { uri: profile.image_url } : require('../../assets/images/avatar_default.webp')}
              style={[styles.avatar, { borderColor: colors.buttonColor }]}
            />
            <View style={{ flex: 1 }}>
              <View style={styles.nameRow}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{profile?.username || ' '}</Text>
                {/* Settings page: Account (profile editing is there), preferences, info. */}
                <TouchableOpacity
                  onPress={() => {
                    triggerHaptic('selection');
                    navigation.navigate('ProfileSettings');
                  }}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityRole="button"
                  accessibilityLabel={t('profile.settings', 'Ayarlar')}
                  style={[styles.editButton, { backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.06)' }]}
                >
                  <PhosphorIcon icon={ICONS.settings} size={21} color={colors.text} />
                </TouchableOpacity>
              </View>
              <Text style={[styles.email, { color: colors.muted }]} numberOfLines={1}>{profile?.email || ' '}</Text>
            </View>
          </View>

          <View style={styles.statsRow}>
            {stats.map((stat, index) => (
              <View key={stat.key} style={styles.stat}>
                {index > 0 ? <View style={[styles.statSeparator, { backgroundColor: colors.border }]} /> : null}
                <Text style={[styles.statValue, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {stat.value}
                </Text>
                <Text style={[styles.statLabel, { color: colors.muted }]} numberOfLines={1}>{stat.label}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.body}>
          <View style={[styles.divider, styles.statsDivider, { backgroundColor: colors.border }]} />

          {/* Streak: flame + days, the longest streak, this week, the badges.
              The goal, calendar and badge details are on the Streak page. */}
          <Pressable
            onPress={() => {
              triggerHaptic('selection');
              navigation.navigate('Streak');
            }}
            style={({ pressed }) => [
              styles.streakCard,
              { backgroundColor: colors.cardBackground },
              pressed ? { opacity: 0.85 } : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel={t('streak.title', 'Seri')}
          >
            <View style={styles.streakHeader}>
              <Image source={flame.image} style={{ width: 30, height: 30 * FLAME_RATIO }} contentFit="contain" />
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: colors.text }]} numberOfLines={1}>
                  {t('swipeDeck.completion.streakDays', { count: streak, defaultValue: `${streak} günlük seri` })}
                </Text>
                <Text style={[typography.styles.footnote, styles.cardSubtitle, { color: colors.muted }]} numberOfLines={1}>
                  {bestStreak > 0
                    ? t('streak.best', { count: bestStreak, defaultValue: `En uzun serin ${bestStreak} gün` })
                    : `${t('streak.today', 'Bugün')} ${todaySwipes}/${dailyGoal} ${t('home.activity.cards', 'kart')}`}
                </Text>
              </View>
              <PhosphorIcon icon={ICONS.chevronRight} size={18} color={colors.muted} />
            </View>
            <StreakWeek summary={activity} colors={colors} isDarkMode={isDarkMode} language={i18n.language} size={30} />
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <StreakMedalRow bestStreak={bestStreak} size={31} />
          </Pressable>

          {/* Widget: a small picture of it and how many decks it shows. */}
          <Pressable
            onPress={() => {
              triggerHaptic('selection');
              navigation.navigate('WidgetSettings');
            }}
            style={({ pressed }) => [
              styles.widgetCard,
              { backgroundColor: colors.cardBackground },
              pressed ? { opacity: 0.85 } : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel={t('widget.title', 'Widget')}
          >
            <WidgetThumb card={widgetCard || sampleWidgetCard()} mode={widgetMode} color={widgetColor} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: colors.text }]} numberOfLines={1}>{t('widget.title', 'Widget')}</Text>
              <Text style={[typography.styles.footnote, styles.cardSubtitle, { color: colors.muted }]} numberOfLines={2}>
                {widgetDeckCount > 0
                  ? t('library.deckCount', { count: widgetDeckCount, defaultValue: `${widgetDeckCount} deste` })
                  : t('widget.pickDecks', 'Widget için deste seç')}
              </Text>
            </View>
            <PhosphorIcon icon={ICONS.chevronRight} size={18} color={colors.muted} />
          </Pressable>

          <View style={styles.footer}>
            <Text style={styles.footerApp}>{`Knowia v${APP_VERSION}`}</Text>
            <Text style={styles.footerCompany}>© 2026 BB Nova</Text>
          </View>
        </View>
      </Animated.ScrollView>

    </View>
  );
}

const SIDE_PADDING = 14;

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: SIDE_PADDING,
    paddingBottom: 18,
  },
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  name: {
    flexShrink: 1,
    fontSize: fontSizes.title3,
    fontFamily: fonts.bold,
  },
  editButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },
  email: {
    marginTop: 2,
    fontSize: fontSizes.footnote,
  },
  statsRow: {
    flexDirection: 'row',
    marginTop: 20,
  },
  stat: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  statSeparator: {
    position: 'absolute',
    left: 0,
    top: 4,
    bottom: 4,
    width: StyleSheet.hairlineWidth,
  },
  statValue: {
    fontSize: fontSizes.title3,
    fontFamily: fonts.bold,
  },
  statLabel: {
    marginTop: 2,
    fontSize: fontSizes.caption,
  },
  body: {
    paddingHorizontal: SIDE_PADDING,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  statsDivider: {
    marginBottom: 16,
  },
  cardTitle: {
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.semibold,
  },
  cardSubtitle: {
    marginTop: 1,
  },
  streakCard: {
    gap: 12,
    padding: 14,
    borderRadius: 26,
    borderCurve: 'continuous',
  },
  streakHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  widgetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    marginTop: 12,
    borderRadius: 26,
    borderCurve: 'continuous',
  },
  footer: {
    alignItems: 'center',
    marginTop: 24,
  },
  footerApp: {
    fontSize: fontSizes.subhead,
    color: '#888888',
    fontFamily: fonts.medium,
    marginBottom: 4,
  },
  footerCompany: {
    fontSize: fontSizes.caption,
    color: '#AAAAAA',
  },
});
