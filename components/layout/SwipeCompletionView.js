import { useEffect, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, {
  Easing, FadeIn, FadeInDown, ZoomIn, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text, MAX_FONT_SIZE_MULTIPLIER } from '../ui/AppText';
import { typography, fontSizes, fonts, lineHeights } from '../../theme/typography';
import PhosphorIcon from '../ui/PhosphorIcon';
import CreateButton from '../tools/CreateButton';
import { ICONS, getCategoryDecorIcon } from '../../theme/icons';
import { CARD_CORNER_LIGHT, CATEGORY_DECOR_COLOR, getCategoryColors } from '../../theme/colors';
import { Image } from '../ui/AppImage';
import { triggerHaptic } from '../../lib/hapticManager';
import { STREAK_BADGES, MEDAL_RATIO } from '../../services/StreakService';
import SharePosterPreview from './ShareCardPoster';

// "in 5 min" / "in 2 h" / "in 3 days"; also used by the card detail sheet.
export const formatFutureReview = (dateString, t) => {
  const minutes = Math.max(1, Math.ceil((new Date(dateString).getTime() - Date.now()) / 60000));
  if (minutes < 60) return t('swipeDeck.completion.minutesFromNow', { count: minutes, defaultValue: `${minutes} dk sonra` });
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return t('swipeDeck.completion.hoursFromNow', { count: hours, defaultValue: `${hours} sa sonra` });
  return t('swipeDeck.completion.daysFromNow', { count: Math.ceil(hours / 24), defaultValue: `${Math.ceil(hours / 24)} gün sonra` });
};

const ORANGE = '#F98A21';
const GREEN = '#27AE60';

// Staggered entrance of the empty version's blocks (runs once).
const enter = (index) => FadeInDown.duration(420).delay(80 + index * 70);

// The hedgehog behind the progress card: only its upper part is in the files.
const MASCOT_HEIGHT = 112;
const MASCOT = {
  cheer: { source: require('../../assets/images/mascot/cheer.webp'), ratio: 512 / 360 },
  wave: { source: require('../../assets/images/mascot/wave.webp'), ratio: 464 / 360 },
  think: { source: require('../../assets/images/mascot/think.webp'), ratio: 372 / 360 },
};
// The headline waits this long for the server summary, then goes without it.
const HEADLINE_WAIT_MS = 1200;

/** The hedgehog coming up from behind the card. */
function Mascot({ pose }) {
  const offset = useSharedValue(MASCOT_HEIGHT);
  useEffect(() => {
    offset.value = withSpring(0, { damping: 15, stiffness: 140 });
  }, [offset]);
  const rise = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }));
  const { source, ratio } = MASCOT[pose];
  return (
    <Reanimated.View style={rise}>
      <Image source={source} style={{ height: MASCOT_HEIGHT, width: MASCOT_HEIGHT * ratio }} contentFit="contain" />
    </Reanimated.View>
  );
}

/**
 * The hedgehog behind a card in the deck's colour, category icon in its corner.
 * Used at the end of a session and for a CSV import. No pose, no hedgehog; a
 * new pose comes up again.
 */
export function MascotCard({ pose, categorySortOrder, colors, children }) {
  return (
    <>
      <View style={styles.mascotSlot} pointerEvents="none">
        {pose ? <Mascot key={pose} pose={pose} /> : null}
      </View>
      <View style={styles.mascotCard}>
        <LinearGradient colors={getCategoryColors(colors, categorySortOrder)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={CARD_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 0.7 }} style={StyleSheet.absoluteFill} />
        <PhosphorIcon icon={getCategoryDecorIcon(categorySortOrder)} size={156} color={CATEGORY_DECOR_COLOR} style={styles.cardDecor} />
        {children}
      </View>
    </>
  );
}

/** White: learned before this session; orange: learned in it (grows in). */
function ProgressTrack({ before, gained, total }) {
  const grow = useSharedValue(0);
  useEffect(() => {
    grow.value = withDelay(350, withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) }));
  }, [grow]);
  const gainedPercent = total > 0 ? (gained / total) * 100 : 0;
  const gainedStyle = useAnimatedStyle(() => ({ width: `${gainedPercent * grow.value}%` }), [gainedPercent]);
  return (
    <View style={mascotCardStyles.track}>
      <View style={[styles.cardTrackBefore, { width: `${total > 0 ? (before / total) * 100 : 0}%` }]} />
      <Reanimated.View style={[styles.cardTrackGained, gainedStyle]} />
    </View>
  );
}

/**
 * End of a swipe session.
 *
 * On top a headline that fits how it went, with the hedgehog behind a card in
 * the deck's colour: how much of the chapter (or deck) is learned, the part
 * gained in this session in orange. Then the session's numbers, today's goal,
 * the next review and a new streak badge. The buttons stay at the bottom: next
 * chapter when there is one (also when this one is fully learned), done.
 *
 * Numbers come from the server (swipe_session_summary, card_progress_counts).
 * Until they arrive, or if they fail, the screen's own counters are shown.
 * An empty chapter gets a short "nothing to study right now" version.
 *
 * chapter: undefined → whole deck, null → cards without a chapter, object → that chapter.
 * startProgress: { total, learned } of the same scope when the session started.
 */
export default function SwipeCompletionView({
  isEmptyChapter,
  deckName,
  chapter,
  categorySortOrder,
  startProgress,
  sessionLearned,
  sessionTargetCount,
  totalSwipeCount,
  completionSummary,
  nextChapter,
  onBack,
  onNextChapter,
  colors,
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const counts = completionSummary?.sessionCounts;
  const studied = counts?.studied || sessionTargetCount || 0;
  const learned = Math.min(counts ? counts.learned : (sessionLearned || 0), studied);
  const toReview = counts ? counts.learning : Math.max(studied - learned, 0);
  const swipes = totalSwipeCount || 0;

  const activity = completionSummary?.activity;
  const goal = activity?.daily_goal ?? 0;
  const todaySwipes = activity?.today_swipes ?? 0;
  const goalRatio = goal > 0 ? Math.min(1, todaySwipes / goal) : 0;

  // A streak badge reached with this session: its medal pops in, with a share
  // button that opens the badge's share image.
  const newBadge = completionSummary?.newBadge != null ? STREAK_BADGES[completionSummary.newBadge] : null;
  const followingBadge = completionSummary?.newBadge != null ? STREAK_BADGES[completionSummary.newBadge + 1] : null;
  useEffect(() => {
    if (newBadge) triggerHaptic('success');
  }, [newBadge]);
  const [posterVisible, setPosterVisible] = useState(false);
  const shareBadge = () => {
    if (!newBadge) return;
    triggerHaptic('selection');
    setPosterVisible(true);
  };

  // Learned cards of the chapter / deck. Without any counts the card shows
  // this session alone.
  const start = startProgress?.total > 0 ? startProgress : null;
  const total = completionSummary?.progress?.total || start?.total || studied;
  const learnedNow = Math.min(
    total,
    completionSummary?.progress ? completionSummary.progress.learned : (start?.learned || 0) + learned,
  );
  const gained = Math.max(0, learnedNow - (start?.learned || 0));
  const percent = total > 0 ? Math.floor((learnedNow / total) * 100) : 0;
  const nextReview = counts?.nextReview || completionSummary?.reviews?.nearest || null;

  // Headline and pose are chosen once, with the server's numbers if they come
  // in time, and don't change afterwards.
  const [variant] = useState(() => (Math.random() < 0.5 ? 0 : 1));
  const [mood, setMood] = useState(null);
  const pickMood = () => {
    const ratio = studied > 0 ? learned / studied : 0;
    if (chapter !== null && total > 0 && learnedNow >= total && gained > 0) return { key: chapter ? 'chapterDone' : 'deckDone', pose: 'cheer' };
    if (activity?.today_goal_met && todaySwipes - swipes < goal) return { key: 'goalDone', pose: 'cheer' };
    if (ratio >= 0.8) return { key: 'great', pose: 'cheer' };
    if (ratio >= 0.4) return { key: 'good', pose: 'wave' };
    return { key: 'hard', pose: 'think' };
  };
  const summaryReady = completionSummary != null;
  useEffect(() => {
    if (isEmptyChapter || mood) return undefined;
    if (summaryReady) {
      setMood(pickMood());
      return undefined;
    }
    const timer = setTimeout(() => setMood(pickMood()), HEADLINE_WAIT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEmptyChapter, mood, summaryReady]);

  const headlines = {
    chapterDone: [t('swipeDeck.completion.titleChapterDone', 'Bu bölüm artık senin!')],
    deckDone: [t('swipeDeck.completion.titleDeckDone', 'Bu deste artık senin!')],
    goalDone: [t('swipeDeck.completion.titleGoalDone', 'Hedef tamam!')],
    great: [t('swipeDeck.completion.titleRolling', 'Harika gidiyorsun!'), t('swipeDeck.completion.titleGreat', 'Mükemmel!')],
    good: [t('swipeDeck.completion.titleGood', 'Harika iş!'), t('swipeDeck.completion.titleKeepGoing', 'İyi gidiyorsun')],
    hard: [t('swipeDeck.completion.titleHard', 'Bir turda daha oturur'), t('swipeDeck.completion.titleHardAlt', 'Tekrar ettikçe kolaylaşır')],
  };
  const headline = mood ? headlines[mood.key][variant % headlines[mood.key].length] : '';

  const scopeTitle = chapter
    ? `${t('chapters.chapter', 'Bölüm')} ${chapter.ordinal ?? ''}`.trim()
    : chapter === null ? t('chapterCards.noChapter', 'Atanmamış kartlar') : null;

  const actions = (
    <View style={[styles.footer, { paddingBottom: insets.bottom + (nextChapter ? 4 : 16) }]}>
      <View style={styles.primaryRow}>
        <CreateButton
          text={nextChapter ? t('swipeDeck.completion.nextChapter', 'Sonraki bölüm') : t('swipeDeck.completion.done', 'Bitir')}
          onPress={nextChapter ? onNextChapter : onBack}
          textStyle={styles.primaryBtnText}
        />
      </View>
      {nextChapter ? (
        <TouchableOpacity activeOpacity={0.7} style={styles.secondaryBtn} onPress={onBack} accessibilityRole="button">
          <Text style={[styles.secondaryBtnText, { color: colors.text }]}>{t('swipeDeck.completion.done', 'Bitir')}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );

  if (isEmptyChapter) {
    return (
      <SafeAreaView edges={['left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.emptyContent}>
          <Reanimated.View entering={enter(0)} style={[styles.emptyIcon, { backgroundColor: ORANGE + '1F' }]}>
            <PhosphorIcon icon={ICONS.time} size={36} color={ORANGE} />
          </Reanimated.View>
          <Reanimated.Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} entering={enter(1)} style={[styles.emptyTitle, { color: colors.text }]}>
            {t('swipeDeck.completion.emptyTitle', 'Bu bölümde şu anda çalışılacak kart yok.')}
          </Reanimated.Text>
          <Reanimated.Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} entering={enter(2)} style={[styles.emptyText, { color: colors.muted }]}>
            {nextReview
              ? t('swipeDeck.completion.emptyNext', {
                when: formatFutureReview(nextReview.at, t),
                count: nextReview.count,
                defaultValue: `Sıradaki tekrar ${formatFutureReview(nextReview.at, t)}: ${nextReview.count} kart.`,
              })
              : t('swipeDeck.completion.emptyNoReview', 'Bütün kartları öğrendin.')}
          </Reanimated.Text>
        </View>
        {actions}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 52 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.titleSlot}>
          {mood ? (
            <Reanimated.View entering={FadeIn.duration(260)}>
              <Text
                style={[mascotCardStyles.title, { color: colors.text }]}
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                accessibilityRole="header"
              >
                {headline}
              </Text>
            </Reanimated.View>
          ) : null}
        </View>

        {/* The chapter (or deck) this session was about */}
        <MascotCard pose={mood?.pose} categorySortOrder={categorySortOrder} colors={colors}>
          {scopeTitle ? <Text style={mascotCardStyles.deck} numberOfLines={1}>{deckName}</Text> : null}
          <Text style={styles.cardScope} numberOfLines={scopeTitle ? 1 : 2}>{scopeTitle || deckName}</Text>
          <View style={mascotCardStyles.numbers}>
            <Text style={mascotCardStyles.number}>
              {percent}
              <Text style={mascotCardStyles.unit}>%</Text>
            </Text>
            <Text style={mascotCardStyles.side} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {t('swipeDeck.completion.learnedOf', { learned: learnedNow, total, defaultValue: `${learnedNow}/${total} kart öğrenildi` })}
            </Text>
          </View>
          <ProgressTrack before={learnedNow - gained} gained={gained} total={total} />
        </MascotCard>

        <View style={styles.numbers}>
          {[
            { key: 'learned', value: learned, label: t('swipeDeck.completion.statLearned', 'Öğrendin') },
            { key: 'review', value: toReview, label: t('swipeDeck.completion.statReviewShort', 'Tekrar gelecek') },
            // every swipe and skip, repeats included: the same card can come
            // back several times, so this can be more than the cards studied
            { key: 'swipes', value: swipes, label: t('swipeDeck.completion.statSwipes', 'Kaydırma') },
          ].map((stat) => (
            <View key={stat.key} style={styles.number}>
              <Text style={[styles.numberValue, { color: colors.text }]}>{stat.value}</Text>
              <Text style={[styles.numberLabel, { color: colors.muted }]} numberOfLines={2}>{stat.label}</Text>
            </View>
          ))}
        </View>

        {activity && goal > 0 ? (
          <Reanimated.View entering={FadeIn.duration(260)} style={styles.goal}>
            <View style={styles.row}>
              <PhosphorIcon icon={ICONS.goal} size={20} color={activity.today_goal_met ? GREEN : ORANGE} />
              <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>{t('swipeDeck.completion.todayGoal', 'Günlük Hedef')}</Text>
              <Text style={[styles.rowValue, { color: colors.text }]}>{todaySwipes}/{goal}</Text>
            </View>
            <View style={[styles.track, { backgroundColor: colors.progressBar }]}>
              <View style={[styles.fill, { width: `${Math.max(goalRatio > 0 ? 3 : 0, goalRatio * 100)}%`, backgroundColor: activity.today_goal_met ? GREEN : ORANGE }]} />
            </View>
          </Reanimated.View>
        ) : null}

        {nextReview ? (
          <Reanimated.View entering={FadeIn.duration(260)} style={styles.row}>
            <PhosphorIcon icon={ICONS.nextReview} size={20} color={ORANGE} />
            <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>{t('swipeDeck.completion.nextReview', 'Sıradaki tekrar')}</Text>
            <Text style={[styles.rowValue, { color: colors.muted }]}>{formatFutureReview(nextReview.at, t)}</Text>
          </Reanimated.View>
        ) : null}

        {newBadge ? (
          <View style={styles.badge}>
            <Reanimated.View entering={ZoomIn.springify().delay(500)}>
              <Image source={newBadge.medal} style={{ width: 56, height: 56 * MEDAL_RATIO }} contentFit="contain" />
            </Reanimated.View>
            <View style={styles.badgeText}>
              <Text style={[styles.badgeTitle, { color: colors.text }]} numberOfLines={2}>
                {t('streak.newBadge', 'Yeni rozet')}: {t('swipeDeck.completion.streakDays', { count: newBadge.days, defaultValue: `${newBadge.days} günlük seri` })}
              </Text>
              {followingBadge ? (
                <Text style={[styles.badgeNext, { color: colors.muted }]} numberOfLines={1}>
                  {t('streak.nextBadge', { count: followingBadge.days, defaultValue: `Sıradaki: ${followingBadge.days} gün` })}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={shareBadge}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={t('onboarding.share', 'Paylaş')}
              style={styles.badgeShare}
            >
              <PhosphorIcon icon={ICONS.shareLink} size={18} color={colors.text} />
            </TouchableOpacity>
          </View>
        ) : null}
      </ScrollView>
      {actions}
      {newBadge ? (
        <SharePosterPreview
          visible={posterVisible}
          kind="badge"
          badgeIndex={completionSummary.newBadge}
          summary={activity}
          onClose={() => setPosterVisible(false)}
        />
      ) : null}
    </SafeAreaView>
  );
}

// The headline over the card and the texts on it.
export const mascotCardStyles = StyleSheet.create({
  title: { fontSize: fontSizes.largeTitle, lineHeight: lineHeights.largeTitle, fontFamily: fonts.bold, letterSpacing: -0.6, textAlign: 'center' },
  deck: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold, color: 'rgba(255, 255, 255, 0.88)', marginBottom: 2 },
  numbers: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, marginTop: 8 },
  number: { fontSize: fontSizes.display, lineHeight: lineHeights.display, fontFamily: fonts.bold, letterSpacing: -1, color: '#fff' },
  unit: { fontSize: fontSizes.title2, letterSpacing: 0 },
  side: { flexShrink: 1, fontSize: fontSizes.body, fontFamily: fonts.semibold, color: '#fff' },
  track: { flexDirection: 'row', height: 9, borderRadius: 5, overflow: 'hidden', backgroundColor: 'rgba(255, 255, 255, 0.28)', marginTop: 10 },
});

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 22, paddingBottom: 24 },

  titleSlot: { minHeight: lineHeights.largeTitle, justifyContent: 'center' },
  // the card covers the last few points, so no gap shows under the hedgehog
  mascotSlot: { height: MASCOT_HEIGHT, marginTop: 14, marginBottom: -6, alignItems: 'center', overflow: 'hidden' },

  mascotCard: { borderRadius: 26, overflow: 'hidden', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 22 },
  cardDecor: { position: 'absolute', right: -26, top: 24, transform: [{ rotate: '-10deg' }] },
  cardScope: { fontSize: fontSizes.title2, lineHeight: lineHeights.title2, fontFamily: fonts.bold, color: '#fff' },
  cardTrackBefore: { height: '100%', backgroundColor: 'rgba(255, 255, 255, 0.85)' },
  cardTrackGained: { height: '100%', backgroundColor: ORANGE },

  numbers: { flexDirection: 'row', marginTop: 20 },
  number: { flex: 1, alignItems: 'center', paddingHorizontal: 4 },
  numberValue: { fontSize: fontSizes.title1, fontFamily: fonts.bold },
  numberLabel: { fontSize: fontSizes.footnote, fontFamily: fonts.regular, textAlign: 'center', marginTop: 2 },

  goal: { gap: 11 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 22 },
  rowTitle: { flex: 1, fontSize: fontSizes.body, fontFamily: fonts.semibold },
  rowValue: { fontSize: fontSizes.body, fontFamily: fonts.semibold },
  track: { height: 10, borderRadius: 5, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 5 },

  badge: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 20 },
  badgeText: { flex: 1, gap: 2 },
  badgeTitle: { fontSize: fontSizes.body, fontFamily: fonts.semibold },
  badgeNext: { fontSize: fontSizes.footnote, fontFamily: fonts.regular },
  badgeShare: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },

  footer: { width: '100%', paddingHorizontal: 16, paddingTop: 8 },
  primaryRow: { flexDirection: 'row' },
  primaryBtnText: { fontFamily: fonts.semibold },
  secondaryBtn: { height: 48, alignItems: 'center', justifyContent: 'center' },
  secondaryBtnText: { fontSize: fontSizes.body, fontFamily: fonts.semibold },

  emptyContent: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 12 },
  emptyIcon: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { ...typography.styles.title2, fontFamily: fonts.bold, textAlign: 'center' },
  emptyText: { fontSize: fontSizes.body, fontFamily: fonts.regular, textAlign: 'center' },
});
