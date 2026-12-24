import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, Pressable, Platform } from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Image } from '../../components/ui/AppImage';
import { Text } from '../../components/ui/AppText';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import TopGlow from '../../components/ui/TopGlow';
import HowToGuideSheet from '../../components/modals/HowToGuideSheet';
import DailyGoalSheet, { goalName } from '../../components/modals/DailyGoalSheet';
import SharePosterPreview from '../../components/layout/ShareCardPoster';
import StreakWeek from '../../components/streak/StreakWeek';
import StreakCalendar from '../../components/streak/StreakCalendar';
import { StreakMedalGrid } from '../../components/streak/StreakMedals';
import { useTheme } from '../../theme/theme';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { ICONS } from '../../theme/icons';
import { useAuth } from '../../contexts/AuthContext';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import { triggerHaptic } from '../../lib/hapticManager';
import {
  getActivitySummary,
  peekActivitySummary,
  setDailyGoal,
  DEFAULT_DAILY_GOAL,
} from '../../services/ProfileService';
import {
  STREAK_DAYS,
  STREAK_BADGES,
  FLAME_RATIO,
  badgeIndexFor,
  streakFlame,
  takeNewBadge,
} from '../../services/StreakService';

const SIDE = 18;
const FLAME_WIDTH = 118;

/**
 * Streak page (Home's 🔥, Profile's streak card): the streak with a flame in
 * the colour of its last badge, today against the daily goal (goal picker
 * here), this week, a month calendar, the badges, and on iOS how to put the
 * streak on the Lock Screen.
 */
export default function StreakScreen() {
  const { colors, isDarkMode } = useTheme();
  const { t, i18n } = useTranslation();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const { showError } = useSnackbarHelpers();

  // The loaded year if there is one, else Home's one-day summary (no calendar
  // days yet, but the numbers are right on the first frame).
  const [activity, setActivity] = useState(() => peekActivitySummary(userId, STREAK_DAYS) || peekActivitySummary(userId, 1));
  const [popIndex, setPopIndex] = useState(null);
  const popCheckedRef = useRef(false);

  const applySummary = useCallback((summary) => {
    if (!summary) return;
    setActivity(summary);
    if (!popCheckedRef.current) {
      popCheckedRef.current = true;
      takeNewBadge(userId, summary.best_streak, 'seen').then((index) => {
        if (index != null) setPopIndex(index);
      });
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return undefined;
      let active = true;
      getActivitySummary(userId, { days: STREAK_DAYS }).then((summary) => {
        if (active) applySummary(summary);
      });
      return () => { active = false; };
    }, [userId, applySummary])
  );

  // Header share button: the streak as a share image.
  const [posterVisible, setPosterVisible] = useState(false);
  useLayoutEffect(() => {
    navigation.setOptions({
      title: t('streak.title', 'Seri'),
      headerRight: () => (
        <TouchableOpacity
          onPress={() => {
            triggerHaptic('selection');
            setPosterVisible(true);
          }}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel={t('share.shareImage', 'Görsel olarak paylaş')}
        >
          <PhosphorIcon icon={ICONS.shareLink} size={22} color={colors.text} />
        </TouchableOpacity>
      ),
    });
  }, [navigation, t, colors.text]);

  const streak = activity?.current_streak ?? 0;
  const best = activity?.best_streak ?? 0;
  const goal = activity?.daily_goal ?? DEFAULT_DAILY_GOAL;
  const done = activity?.today_swipes ?? 0;
  const flame = streakFlame(streak);

  // Daily goal: the sheet that used to be on Profile.
  const goalSheetRef = useRef(null);
  const openGoalSheet = () => {
    triggerHaptic('selection');
    goalSheetRef.current?.present();
  };
  const handleGoalSelect = useCallback(async (value) => {
    if (!userId || value === goal) return;
    const previous = activity;
    setActivity((prev) => (prev ? { ...prev, daily_goal: value } : prev));
    try {
      await setDailyGoal(userId, value);
      const fresh = await getActivitySummary(userId, { days: STREAK_DAYS, force: true });
      if (fresh) setActivity(fresh);
    } catch {
      setActivity(previous);
      showError(t('profile.activity.goalSaveError', 'Günlük hedef kaydedilemedi'));
    }
  }, [activity, goal, showError, t, userId]);

  const [lockGuideVisible, setLockGuideVisible] = useState(false);
  const earnedCount = badgeIndexFor(best) + 1;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <TopGlow id="streakTopGlow" color={flame.color} strength={isDarkMode ? 0.3 : 0.16} height={insets.top + 330} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Flame + streak */}
        <View style={styles.hero}>
          <Image source={flame.image} style={{ width: FLAME_WIDTH, height: FLAME_WIDTH * FLAME_RATIO }} contentFit="contain" />
          <View style={styles.countRow}>
            <Text style={[styles.count, { color: colors.text }]} numberOfLines={1}>{streak}</Text>
            <Text style={[styles.countLabel, { color: colors.subtext || colors.text }]} numberOfLines={1}>
              {t('streak.daysLabel', { count: streak, defaultValue: 'günlük seri' })}
            </Text>
          </View>
          {best > 0 ? (
            <Text style={[typography.styles.subhead, { color: colors.muted, marginTop: 8 }]}>
              {t('streak.best', { count: best, defaultValue: `En uzun serin ${best} gün` })}
            </Text>
          ) : null}
        </View>

        {/* Today against the goal; the goal is changed here. */}
        <View style={[styles.section, { marginTop: 22 }]}>
          <View style={styles.todayRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: colors.muted }]} numberOfLines={1}>
                {`${t('streak.today', 'Bugün')} · ${goalName(goal, t)}`}
              </Text>
              <Text style={[styles.todayCount, { color: colors.text }]} numberOfLines={1}>
                {done}
                <Text style={{ color: colors.muted, fontFamily: fonts.semibold }}>{`/${goal} ${t('home.activity.cards', 'kart')}`}</Text>
              </Text>
            </View>
            <TouchableOpacity
              onPress={openGoalSheet}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              style={[styles.pill, { backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.06)' }]}
            >
              <Text style={[typography.styles.headline, { color: colors.text, fontSize: fontSizes.footnote }]}>
                {t('profile.activity.change', 'Değiştir')}
              </Text>
            </TouchableOpacity>
          </View>
          <View style={[styles.track, { backgroundColor: isDarkMode ? '#3A3A3A' : '#E6E2D8' }]}>
            <View style={[styles.fill, { backgroundColor: colors.buttonColor, width: `${Math.min(1, done / Math.max(1, goal)) * 100}%` }]} />
          </View>
          <View style={{ marginTop: 16 }}>
            <StreakWeek summary={activity} colors={colors} isDarkMode={isDarkMode} language={i18n.language} />
          </View>
        </View>

        <View style={[styles.calendar]}>
          <StreakCalendar summary={activity} colors={colors} isDarkMode={isDarkMode} language={i18n.language} />
        </View>

        {/* Badges */}
        <View style={[styles.section, { marginTop: 24 }]}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <PhosphorIcon icon={ICONS.medal} size={16} color={colors.buttonColor} />
              <Text style={[styles.label, { color: colors.muted }]}>{t('streak.badges', 'Rozetler')}</Text>
            </View>
            <Text style={[typography.styles.footnote, { color: colors.muted }]}>{`${earnedCount}/${STREAK_BADGES.length}`}</Text>
          </View>
          <StreakMedalGrid bestStreak={best} currentStreak={streak} popIndex={popIndex} colors={colors} />
        </View>

        {/* The streak widget is on the iOS Lock Screen only. */}
        {Platform.OS === 'ios' ? (
          <>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <Pressable
              onPress={() => { triggerHaptic('selection'); setLockGuideVisible(true); }}
              style={({ pressed }) => [styles.lockRow, pressed ? { opacity: 0.7 } : null]}
              accessibilityRole="button"
            >
              <LinearGradient colors={['#4A6FA5', '#2B3D63', '#1D2540']} locations={[0, 0.6, 1]} start={{ x: 0, y: 0 }} end={{ x: 0.6, y: 1 }} style={styles.wallpaper}>
                <View style={styles.lockWidget}>
                  <PhosphorIcon icon={ICONS.fire} size={12} color="#FFFFFF" />
                  <Text style={styles.lockWidgetText}>{streak}</Text>
                </View>
              </LinearGradient>
              <View style={{ flex: 1 }}>
                <Text style={[typography.styles.headline, { color: colors.text }]} numberOfLines={2}>
                  {t('streak.lockTitle', 'Seriyi kilit ekranında gör')}
                </Text>
                <Text style={[typography.styles.footnote, { color: colors.muted, marginTop: 2 }]} numberOfLines={2}>
                  {t('streak.lockDesc', "Seri widget'ı nasıl eklenir")}
                </Text>
              </View>
              <PhosphorIcon icon={ICONS.chevronRight} size={18} color={colors.muted} />
            </Pressable>
          </>
        ) : null}
      </ScrollView>

      <DailyGoalSheet
        sheetRef={goalSheetRef}
        goal={goal}
        onSelect={handleGoalSelect}
        colors={colors}
        isDarkMode={isDarkMode}
        bottomInset={insets.bottom}
      />
      <SharePosterPreview
        visible={posterVisible}
        kind="streak"
        summary={activity}
        onClose={() => setPosterVisible(false)}
        onError={() => showError(t('share.shareError', 'Paylaşım başlatılamadı'))}
      />
      {Platform.OS === 'ios' ? (
        <HowToGuideSheet
          isVisible={lockGuideVisible}
          onClose={() => setLockGuideVisible(false)}
          title={t('streak.lockTitle', 'Seriyi kilit ekranında gör')}
          intro={t('streak.lockIntro', 'Serin kilit ekranında dursun, uygulamayı açmadan gör.')}
          steps={[
            { icon: ICONS.locked, title: t('widget.guide.lockTitle', 'Kilit ekranına ekle'), description: t('widget.guide.lockDesc') },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  hero: {
    alignItems: 'center',
    paddingTop: 8,
  },
  countRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 6,
    paddingHorizontal: SIDE,
  },
  count: {
    fontSize: 56,
    lineHeight: 64,
    fontFamily: fonts.bold,
    letterSpacing: -1.5,
  },
  countLabel: {
    fontSize: fontSizes.title3,
    fontFamily: fonts.semibold,
    flexShrink: 1,
  },
  section: {
    paddingHorizontal: SIDE,
  },
  todayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  label: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.bold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  todayCount: {
    marginTop: 4,
    fontSize: fontSizes.title2,
    fontFamily: fonts.bold,
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  track: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 12,
  },
  fill: {
    height: '100%',
    borderRadius: 4,
  },
  calendar: {
    marginTop: 24,
    paddingHorizontal: 14,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: SIDE,
    marginTop: 22,
  },
  lockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: SIDE,
    paddingVertical: 16,
  },
  wallpaper: {
    width: 72,
    height: 58,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockWidget: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  lockWidgetText: {
    color: '#FFFFFF',
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
  },
});
