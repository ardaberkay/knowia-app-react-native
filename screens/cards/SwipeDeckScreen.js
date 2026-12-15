import { memo, useEffect, useState, useCallback, useRef, useMemo, useLayoutEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, Pressable, Platform, BackHandler, useWindowDimensions } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { Text, MAX_FONT_SIZE_MULTIPLIER } from '../../components/ui/AppText';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Reanimated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  Easing,
  interpolate,
  interpolateColor,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStableHeaderHeight } from '../../components/ui/TabBarInset';
import { useTheme } from '../../theme/theme';
import { typography, fontSizes, fonts, lineHeightFor } from '../../theme/typography';
import {
  getChapterProgressCounts,
  getSwipeSessionCompletionCounts,
  getChapterFutureReviewSummary,
  getSwipeSessionNextCards,
  recordSwipeSessionSwipe,
  undoLastSwipe,
  endSwipeSession,
} from '../../services/CardService';
import { getSwipeStart, markSwipeSaving, SWIPE_SESSION_BATCH_LIMIT as SESSION_BATCH_LIMIT } from '../../services/SwipeStartLoader';
import { invalidateCache, markCachedQueriesStale, hasSeenSwipeTutorial, markSwipeTutorialSeen } from '../../services/CacheService';
import { getActivitySummary, invalidateActivitySummary } from '../../services/ProfileService';
import { listChapters } from '../../services/ChapterService';
import { useAuth } from '../../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import { addFavoriteCard, removeFavoriteCard } from '../../services/FavoriteService';
import * as BlockService from '../../services/BlockService';
import ReportModal from '../../components/modals/ReportModal';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import SwipeFlipCard, { SwipeCardActions } from '../../components/layout/SwipeFlipCard';
import CardDetailSheet from '../../components/layout/CardDetailView';
import { SwipeCardStage } from '../../components/layout/SwipeCardDeck';
import VoiceSettingsSheet from '../../components/modals/VoiceSettingsSheet';
import SwipeTutorialOverlay from '../../components/layout/SwipeTutorialOverlay';
import SwipeCompletionView from '../../components/layout/SwipeCompletionView';
import { MenuView } from '@expo/ui/community/menu';
import { isSpeechAvailable, useCardSpeech } from '../../lib/speech';
import { triggerHaptic } from '../../lib/hapticManager';
import { maybePromptForReview, getReviewMilestones } from '../../services/ReviewPromptService';
import { getCategoryColors } from '../../theme/colors';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { menuIcon } from '../../theme/menuIcons';

// Eğer henüz yoksa AnimatedPressable'ı oluştur (önceki sayfalardaki gibi)
const AnimatedPressable = Reanimated.createAnimatedComponent(Pressable);

const learnedRuntimeState = {
  userId: null,
  baseLearned: 0,
  deltaLearned: 0,
  lastSyncedAt: 0,
};

// Counter number. Once the screen has loaded (`active`), the first value
// counts up from 0 to the chapter's number; after that changes are instant
// (the pill's own pop animation marks them).
const COUNT_UP_MS = 600;
const CountUpText = ({ value, active, style }) => {
  const [shown, setShown] = useState(0);
  const countedRef = useRef(false);

  useEffect(() => {
    if (!active) return undefined;
    if (countedRef.current || value <= 0) {
      countedRef.current = true;
      setShown(value);
      return undefined;
    }
    countedRef.current = true;
    const start = Date.now();
    let frame;
    const tick = () => {
      const p = Math.min(1, (Date.now() - start) / COUNT_UP_MS);
      setShown(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      setShown(value);
    };
  }, [active, value]);

  return (
    <Reanimated.Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} style={style}>
      {shown}
    </Reanimated.Text>
  );
};

// What the counters show can be a few swipes ahead of the screen: a number
// changes the moment a card is let go, while the screen itself is drawn
// again only later, in a quiet moment (drawing it while a card is moving
// makes the card stutter). So a number is not one text that gets a new
// value: the values around the one the screen last drew are all there, on
// top of each other, and a UI-thread value picks the one to show. Changing
// the number renders nothing.
const RING_SIZE = 9;
const RING_REACH = 4; // values from 4 below to 4 above the drawn one
const RING_SLOTS = Array.from({ length: RING_SIZE }, (_, slot) => slot);
// The value near `base` that belongs in a slot. A value keeps its slot while
// `base` moves, so the texts already there are not touched.
const ringValueFor = (slot, base) => {
  const low = base - RING_REACH;
  return low + ((((slot - low) % RING_SIZE) + RING_SIZE) % RING_SIZE);
};

// How a number changes: the old value slides up and fades, the new one
// comes up from below (the other way round when a number goes down).
const ROLL_PX = 12;
const ROLL_TIMING = { duration: 260, easing: Easing.out(Easing.cubic) };

const RingValue = memo(function RingValue({ value, position, style }) {
  const animatedStyle = useAnimatedStyle(() => {
    const offset = value - position.value;
    const distance = Math.abs(offset);
    return {
      opacity: distance >= 1 ? 0 : 1 - distance,
      transform: [{ translateY: offset * ROLL_PX }],
    };
  }, [position, value]);
  return (
    <Reanimated.Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} style={[style, animatedStyle]}>
      {value >= 0 ? value : ''}
    </Reanimated.Text>
  );
});

// `value`: the number the screen last drew (it sizes the box). `position`:
// where the number on screen is (shared value, moves from one number to the
// next when it changes).
const RingNumber = memo(function RingNumber({ value, position, textStyle, hostStyle, alignRight = false }) {
  const valueStyle = useMemo(
    () => [textStyle, alignRight ? styles.ringValueRight : styles.ringValueCentered],
    [alignRight, textStyle]
  );
  return (
    <Reanimated.View style={hostStyle}>
      <Text numberOfLines={1} style={[textStyle, styles.ringSizer]}>{Math.max(0, value)}</Text>
      {RING_SLOTS.map((slot) => (
        <RingValue key={slot} value={ringValueFor(slot, value)} position={position} style={valueStyle} />
      ))}
    </Reanimated.View>
  );
});

// Left / right badge number: counts up once as the screen comes in, and
// from then on follows `position`.
const CounterNumber = memo(function CounterNumber({ value, position, active, textStyle, fadeStyle }) {
  const [countedUp, setCountedUp] = useState(false);
  useEffect(() => {
    if (!active || countedUp) return undefined;
    const timer = setTimeout(() => setCountedUp(true), COUNT_UP_MS + 80);
    return () => clearTimeout(timer);
  }, [active, countedUp]);
  const countUpStyle = useMemo(() => [textStyle, fadeStyle], [fadeStyle, textStyle]);

  if (!countedUp) return <CountUpText value={value} active={active} style={countUpStyle} />;
  return <RingNumber value={value} position={position} textStyle={textStyle} hostStyle={fadeStyle} />;
});

// "12/40" above the card, with the repeat mark (to its left) for a card that
// came back.
const MiddleProgress = memo(function MiddleProgress({ value, position, total, reinserted, textColor, markBackground }) {
  const textStyle = useMemo(() => [styles.deckProgressText, { color: textColor }], [textColor]);
  const markStyle = useAnimatedStyle(() => ({ opacity: reinserted.value }));
  return (
    <View style={styles.middleProgressRow}>
      <Reanimated.View style={[styles.middleRepeatMark, { backgroundColor: markBackground }, markStyle]}>
        <PhosphorIcon icon={ICONS.repeat} size={18} color={textColor} />
      </Reanimated.View>
      <RingNumber value={value} position={position} textStyle={textStyle} alignRight />
      <Text style={textStyle}>/{total}</Text>
    </View>
  );
});

// The reveal (placeholder deck gathering, counters and progress coming in)
// waits until the first card has mounted under the placeholder and the
// screen's push transition is over, so neither one stutters the animation.
// Was 500 (from the screen opening). Off: the chapter sheet now closes before
// the push starts, and the reveal already waits for the push (transitionEnd).
// If the gather stutters again, put 500 back.
const REVEAL_MIN_MS = 0;
const REVEAL_SETTLE_MS = 120; // after the cards arrive
// The rest of the screen (counters, progress, swiping) comes in once the
// placeholder has gathered, so the gather plays alone (it stuttered when they
// all started in the same frames, on chapters that load fast).
const CHROME_AFTER_REVEAL_MS = 320;
const TRANSITION_FALLBACK_MS = 900; // reveal anyway if 'transitionEnd' never fires

// --- Alt kontrol butonu ---
const AnimatedTimeButton = memo(function AnimatedTimeButton({ onPress, label, time, buttonStyle, textColor }) {
  const isPressed = useSharedValue(0);

  const animatedStyle = useAnimatedStyle(() => {
    const timingConfig = { duration: 150 };

    return {
      transform: [
        { scale: withTiming(isPressed.value ? 0.98 : 1, timingConfig) }
      ],
      opacity: withTiming(isPressed.value ? 0.75 : 1, timingConfig),
    };
  });

  return (
    <AnimatedPressable
      style={[buttonStyle, animatedStyle]}
      onPressIn={() => { isPressed.value = 1; }}
      onPressOut={() => { isPressed.value = 0; }}
      onPress={() => {
        triggerHaptic('light');
        requestAnimationFrame(() => {
          onPress();
        });
      }}
    >
      <View style={styles.timeButtonTextColumn}>
        <Text
          style={[styles.timeButtonLabel, { color: textColor, lineHeight: lineHeightFor(label, 18) }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          maxFontSizeMultiplier={1}
        >
          {label}
        </Text>
        <Text
          style={[styles.timeButtonTime, { color: textColor, lineHeight: lineHeightFor(time, 14) }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          maxFontSizeMultiplier={1}
        >
          {time}
        </Text>
      </View>
    </AnimatedPressable>
  );
});

// --- Top row: the two counters and "12/40" ---
// On their own so that the screen being drawn again (after every swipe) does
// not redo their animated styles; they are drawn again only when a number
// the screen holds changes.
const COUNTER_LEFT_INACTIVE = '#f3a14c';
const COUNTER_RIGHT_INACTIVE = '#6faa72';
const COUNTER_RIGHT_ACTIVE = '#3e8e41';
// Counters follow the card's own swipe phases (components/layout/SwipeFlipCard):
// the number fades out exactly while the card text fades (55–68% of the
// label distance), and the icon + colour come in exactly while the card's
// "Tekrar et" / "Öğrendim" label comes in (68–100%). Same distance formula.
const SWIPE_TEXT_FADE = [0.55, 0.68];
const SWIPE_LABEL_START = 0.68;
const COUNTERS_IN_SPRING = { damping: 16, stiffness: 170, mass: 0.8 };

const SwipeCounterRow = memo(function SwipeCounterRow({
  leftCount,
  rightCount,
  middleValue,
  total,
  chromeRevealed,
  leftShown,
  rightShown,
  middleShown,
  reinsertedShown,
  activeSwipeX,
  cardWidthValue,
  colors,
}) {
  const leftActiveColor = colors.buttonColor;

  // Hidden off the screen edges while loading; they slide in with the cards.
  const countersIn = useSharedValue(0);
  useEffect(() => {
    if (chromeRevealed) countersIn.value = withSpring(1, COUNTERS_IN_SPRING);
  }, [countersIn, chromeRevealed]);

  const leftInStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, countersIn.value * 1.5),
    transform: [{ translateX: (1 - countersIn.value) * -90 }],
  }));
  const rightInStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, countersIn.value * 1.5),
    transform: [{ translateX: (1 - countersIn.value) * 90 }],
  }));

  const leftBoxStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, -activeSwipeX.value / Math.max(80, cardWidthValue.value * 0.28)));
    const v = Math.min(1, Math.max(0, (p - SWIPE_LABEL_START) / (1 - SWIPE_LABEL_START)));
    return {
      backgroundColor: interpolateColor(v, [0, 1], [COUNTER_LEFT_INACTIVE, leftActiveColor]),
    };
  });
  const rightBoxStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, activeSwipeX.value / Math.max(80, cardWidthValue.value * 0.28)));
    const v = Math.min(1, Math.max(0, (p - SWIPE_LABEL_START) / (1 - SWIPE_LABEL_START)));
    return {
      backgroundColor: interpolateColor(v, [0, 1], [COUNTER_RIGHT_INACTIVE, COUNTER_RIGHT_ACTIVE]),
    };
  });

  const leftCountStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, -activeSwipeX.value / Math.max(80, cardWidthValue.value * 0.28)));
    return { opacity: interpolate(p, SWIPE_TEXT_FADE, [1, 0], 'clamp') };
  });
  const rightCountStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, activeSwipeX.value / Math.max(80, cardWidthValue.value * 0.28)));
    return { opacity: interpolate(p, SWIPE_TEXT_FADE, [1, 0], 'clamp') };
  });

  const leftIconStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, -activeSwipeX.value / Math.max(80, cardWidthValue.value * 0.28)));
    const v = Math.min(1, Math.max(0, (p - SWIPE_LABEL_START) / (1 - SWIPE_LABEL_START)));
    return {
      opacity: interpolate(v, [0, 0.35, 1], [0, 0.35, 1]),
      transform: [{ scale: interpolate(v, [0, 1], [0.9, 1]) }],
    };
  });
  const rightIconStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, activeSwipeX.value / Math.max(80, cardWidthValue.value * 0.28)));
    const v = Math.min(1, Math.max(0, (p - SWIPE_LABEL_START) / (1 - SWIPE_LABEL_START)));
    return {
      opacity: interpolate(v, [0, 0.35, 1], [0, 0.35, 1]),
      transform: [{ scale: interpolate(v, [0, 1], [0.9, 1]) }],
    };
  });

  return (
    <View style={[styles.counterRow, { zIndex: 10, elevation: 10, backgroundColor: 'transparent' }]}>
      <Reanimated.View style={[styles.counterBoxLeft, leftBoxStyle, leftInStyle]}>
        <View style={styles.counterNumberHost}>
          <CounterNumber value={leftCount} position={leftShown} active={chromeRevealed} textStyle={styles.counterText} fadeStyle={leftCountStyle} />
          <Reanimated.View pointerEvents="none" style={[styles.counterIconOverlay, leftIconStyle]}>
            <PhosphorIcon icon={ICONS.time} size={18} color="#fff" />
          </Reanimated.View>
        </View>
      </Reanimated.View>

      <View style={[styles.deckProgressBox, { flexDirection: 'row' }]}>
        {!chromeRevealed ? null : (
          <MiddleProgress
            value={middleValue}
            position={middleShown}
            total={total}
            reinserted={reinsertedShown}
            textColor={colors.text}
            markBackground={colors.cardBackground || 'rgba(128,128,128,0.15)'}
          />
        )}
      </View>

      <Reanimated.View style={[styles.counterBoxRight, rightBoxStyle, rightInStyle]}>
        <View style={styles.counterNumberHost}>
          <CounterNumber value={rightCount} position={rightShown} active={chromeRevealed} textStyle={styles.counterText} fadeStyle={rightCountStyle} />
          <Reanimated.View pointerEvents="none" style={[styles.counterIconOverlay, rightIconStyle]}>
            <PhosphorIcon icon={ICONS.check} size={16} color="#fff" />
          </Reanimated.View>
        </View>
      </Reanimated.View>
    </View>
  );
});

// --- Bottom: repeat-time buttons, progress bar, undo and auto-play ---
// Nothing here changes when a card is swiped (the bar moves through shared
// values), so the screen being drawn again after a swipe skips all of it.
const SKIP_MINUTES = { hard: 10, okay: 60, good: 24 * 60, easy: 7 * 24 * 60 };
const BUTTON_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 };

const SwipeBottomControls = memo(function SwipeBottomControls({
  chromeRevealed,
  colors,
  onSkip,
  onUndo,
  undoDisabled,
  autoPlay,
  onToggleAutoPlay,
  intervalTargetRef,
  onIntervalLayout,
  progressValue,
  shimmerTranslate,
}) {
  const { t } = useTranslation();

  // The fill is as wide as the bar and slides in from the left, and the
  // shimmer moves inside it: only transforms change, never the layout (width
  // and left made the screen lay itself out again on every frame).
  const barWidth = useSharedValue(0);
  const handleProgressBarLayout = useCallback((e) => {
    barWidth.value = e.nativeEvent.layout.width;
  }, [barWidth]);

  const fillStyle = useAnimatedStyle(() => ({
    // hidden until the bar is measured
    opacity: barWidth.value > 0 ? 1 : 0,
    transform: [{ translateX: (progressValue.value - 1) * barWidth.value }],
  }));

  // The shimmer sweeps the bar once when it fills up (after a swipe) and
  // rests out of sight in between. Half as wide as the filled part, sweeping
  // from one fill-width before it to one after. The band is half the bar
  // wide and scaled around its centre, hence the last term.
  const shimmerStyle = useAnimatedStyle(() => {
    const total = barWidth.value;
    const filled = progressValue.value * total;
    return {
      transform: [
        { translateX: (total - filled) + shimmerTranslate.value * filled - (total * (1 - progressValue.value)) / 4 },
        { scaleX: progressValue.value },
      ],
    };
  });

  const hardPress = useCallback(() => onSkip(SKIP_MINUTES.hard), [onSkip]);
  const okayPress = useCallback(() => onSkip(SKIP_MINUTES.okay), [onSkip]);
  const goodPress = useCallback(() => onSkip(SKIP_MINUTES.good), [onSkip]);
  const easyPress = useCallback(() => onSkip(SKIP_MINUTES.easy), [onSkip]);

  return (
    <View
      pointerEvents={chromeRevealed ? 'auto' : 'none'}
      style={styles.bottomControls}
    >
      <View
        ref={intervalTargetRef}
        collapsable={false}
        onLayout={onIntervalLayout}
        style={[styles.horizontalButtonRow, { backgroundColor: colors.buttonColor }]}
      >
        <AnimatedTimeButton
          onPress={hardPress}
          label={t('swipeDeck.levelHard', 'Zor')}
          time={t('swipeDeck.minutes', '10dk+')}
          buttonStyle={styles.horizontalButtonDivided}
          textColor={colors.buttonText}
        />

        <AnimatedTimeButton
          onPress={okayPress}
          label={t('swipeDeck.levelOkay', 'Orta')}
          time={t('swipeDeck.hours', '1sa+')}
          buttonStyle={styles.horizontalButtonDivided}
          textColor={colors.buttonText}
        />

        <AnimatedTimeButton
          onPress={goodPress}
          label={t('swipeDeck.levelGood', 'İyi')}
          time={t('swipeDeck.days', '1g+')}
          buttonStyle={styles.horizontalButtonDivided}
          textColor={colors.buttonText}
        />

        <AnimatedTimeButton
          onPress={easyPress}
          label={t('swipeDeck.levelEasy', 'Kolay')}
          time={t('swipeDeck.sevenDays', '1hf+')}
          buttonStyle={styles.horizontalButton}
          textColor={colors.buttonText}
        />
      </View>

      <View
        onLayout={handleProgressBarLayout}
        style={[styles.progressBarContainer, { backgroundColor: colors.progressBarSwipe }]}
      >
        <Reanimated.View
          style={[
            styles.progressBarFill,
            { backgroundColor: colors.buttonColor },
            fillStyle,
          ]}
        >
          <Reanimated.View style={[styles.progressBarShimmer, shimmerStyle]} />
        </Reanimated.View>
      </View>

      <View style={styles.buttonContainer}>
        <TouchableOpacity
          style={[styles.iconButton, undoDisabled && { opacity: 0.5 }]}
          onPress={onUndo}
          disabled={undoDisabled}
          hitSlop={BUTTON_HIT_SLOP}
        >
          <PhosphorIcon icon={ICONS.undo} size={28} color={colors.orWhite} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.iconButton}
          onPress={onToggleAutoPlay}
          hitSlop={BUTTON_HIT_SLOP}
        >
          {autoPlay ? (
            <PhosphorIcon icon={ICONS.pause} size={30} color={colors.orWhite} />
          ) : (
            <PhosphorIcon icon={ICONS.play} size={22} color={colors.orWhite} />
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
});

export default function SwipeDeckScreen({ route, navigation }) {
  const { deck, chapter } = route.params || {};
  const { colors, isDarkMode } = useTheme();
  const { session } = useAuth();
  const authUserId = session?.user?.id;
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Right on the first frame (remembered from DeckDetail): the measured one
  // arrived a moment late, and on chapters that load fast the card showed a
  // bit high, then slid down.
  const headerHeight = useStableHeaderHeight();

  // The card size is measured and owned by SwipeCardStage (so measuring never
  // re-renders this screen). The counters' swipe worklets read its width here.
  const cardWidthValue = useSharedValue(0);

  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  // Visual counterpart of `loading`: true once the reveal may play.
  const [revealed, setRevealed] = useState(false);
  const screenOpenedAtRef = useRef(Date.now());
  // The push animation (and the chapter sheet closing behind it) must be over
  // before the reveal: small chapters load so fast that the gather overlapped
  // them and stuttered. Fallback in case the event never comes.
  const [transitionDone, setTransitionDone] = useState(false);

  useEffect(() => {
    const unsubscribe = navigation.addListener('transitionEnd', (e) => {
      if (!e?.data?.closing) {
        setTransitionDone(true);
      }
    });
    const fallback = setTimeout(() => setTransitionDone(true), TRANSITION_FALLBACK_MS);
    return () => {
      unsubscribe();
      clearTimeout(fallback);
    };
  }, [navigation]);
  useEffect(() => {
    if (loading || !transitionDone) {
      setRevealed(false);
      return undefined;
    }
    const wait = Math.max(REVEAL_SETTLE_MS, REVEAL_MIN_MS - (Date.now() - screenOpenedAtRef.current));
    const timer = setTimeout(() => setRevealed(true), wait);
    return () => clearTimeout(timer);
  }, [loading, transitionDone]);
  const [chromeRevealed, setChromeRevealed] = useState(false);
  useEffect(() => {
    if (!revealed) {
      setChromeRevealed(false);
      return undefined;
    }
    const timer = setTimeout(() => setChromeRevealed(true), CHROME_AFTER_REVEAL_MS);
    return () => clearTimeout(timer);
  }, [revealed]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const currentIndexRef = useRef(0);
  const pendingIncomingCardsRef = useRef([]);
  const flushPendingIncomingCardsRef = useRef(null);
  const incomingFlushTimerRef = useRef(null);
  const cardsRef = useRef([]);

  const prefetchCardImages = useCallback((list) => {
    if (!Array.isArray(list)) return;
    // Same library (and so the same cache) as the card's image.
    const uris = list.slice(0, 4).map((card) => card?.cards?.image).filter(Boolean);
    if (uris.length > 0) ExpoImage.prefetch(uris, 'memory-disk').catch(() => { });
  }, []);

  const activeCardId = cards[currentIndex]?.card_id;
  const activeCardsLength = Math.max(0, cards.length - currentIndex);

  useEffect(() => {
    prefetchCardImages(cards.slice(currentIndex, currentIndex + 4));
  }, [currentIndex, prefetchCardImages]);

  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);

  const [userId, setUserId] = useState(null);
  // Counters, middle number and progress bar all count the chapter's cards
  // that are dealt with. When the session opens, the chapter splits into:
  // learned (right), planned for later = not learned and not due (left), and
  // this session's cards (new + due), not counted yet. In the session the
  // first swipe of a card counts it: left/skip -> left +1, right -> right +1;
  // a card swiped left earlier in this session and now swiped right moves
  // from left to right. So left + right only grows, up to the chapter total.
  const [leftCount, setLeftCount] = useState(0);
  const [rightCount, setRightCount] = useState(0);
  const [chapterTotal, setChapterTotal] = useState(0);
  // left + right when the session opened: the cards dealt with before it
  const [doneBeforeSession, setDoneBeforeSession] = useState(0);
  // learned in this session only, for the summary screen
  // Read only by the end screen (rendered when the session ends), so a ref.
  const sessionLearnedCountRef = useRef(0);
  // card_id -> 'new' | 'learning' | 'learned', as this screen last left it
  const cardStatusRef = useRef(new Map());
  const swipeDeckRef = useRef(null);
  // The deck tells the screen about a swiped card a moment after it has gone
  // (in a quiet moment). Calling this makes it tell right away: before
  // leaving, and where the screen needs its real index.
  const deckFlushRef = useRef(null);
  // Undo bookkeeping, read only when undoing: refs, kept to the undo limit.
  const historyRef = useRef([]); // card index per swipe
  const [undoDisabled, setUndoDisabled] = useState(false);
  const historyDirectionsRef = useRef([]);
  const totalSwipeCountRef = useRef(0); // read by the end screen
  const [sessionTargetCount, setSessionTargetCount] = useState(0);
  const [completionSummary, setCompletionSummary] = useState(null);
  const [nextChapter, setNextChapter] = useState(null);
  const [autoPlay, setAutoPlay] = useState(false);
  const autoPlayTimeout = useRef(null);
  const autoPlayFlipTimeout = useRef(null);
  const leftCountedCardIds = useRef(new Set());
  const historyLeftCardIds = useRef([]);
  const sessionIdRef = useRef(null);
  const paginationCursorRef = useRef({
    afterSortKey: null,
    afterQueueId: null,
  });
  const currentPositionCursorRef = useRef({
    currentSortKey: null,
    currentQueueId: null,
  });
  const tutorialOverlayRootRef = useRef(null);
  const cardTutorialTargetRef = useRef(null);
  const intervalTutorialTargetRef = useRef(null);
  const { t } = useTranslation();
  const [showSwipeTutorial, setShowSwipeTutorial] = useState(false);
  const [swipeTutorialStep, setSwipeTutorialStep] = useState(0);
  const [firstRenderedCardId, setFirstRenderedCardId] = useState(null);
  const [cardTargetLayout, setCardTargetLayout] = useState(null);
  const [intervalTargetLayout, setIntervalTargetLayout] = useState(null);
  const hasCheckedSwipeTutorialRef = useRef(false);
  // The tutorial is over (seen before, or just closed): its targets are not
  // measured any more. Measuring after every swipe re-rendered the screen.
  const tutorialSettledRef = useRef(false);
  const [favoriteIds, setFavoriteIds] = useState(new Set());
  // The same set, readable right after a change (before the next render).
  const favoriteIdsRef = useRef(favoriteIds);
  // Known from the deck passed in, so the loading placeholder already has the
  // card's colours; the fetched deck confirms it.
  const [categorySortOrder, setCategorySortOrder] = useState(deck?.categories?.sort_order ?? null);
  // Back-face "see more": which cards overflow, and the card whose full
  // content is open in the sheet. The content stays mounted until the sheet
  // has finished closing, so it doesn't empty out mid-animation.
  const [backOverflowIds, setBackOverflowIds] = useState(() => new Set());
  const [frontOverflowIds, setFrontOverflowIds] = useState(() => new Set());
  const [expandedCard, setExpandedCard] = useState(null);
  const [expandedVisible, setExpandedVisible] = useState(false);
  // The sheet's shapes: the card's own fields, and the deck with the
  // category loaded for this screen.
  const expandedSheetCard = useMemo(() => (
    expandedCard?.cards ? { ...expandedCard.cards, id: expandedCard.card_id ?? expandedCard.cards.id } : null
  ), [expandedCard]);
  const expandedSheetDeck = useMemo(() => {
    if (!deck) return null;
    const sortOrder = categorySortOrder ?? deck.categories?.sort_order;
    return { ...deck, categories: { ...(deck.categories || {}), sort_order: sortOrder } };
  }, [categorySortOrder, deck]);
  // Which card shows its back face. Written by the deck's flip callback; a
  // ref, not state, so flipping never re-renders this screen.
  const flippedCardIdRef = useRef(null);
  const handleBackOverflowChange = useCallback((id, overflowing) => {
    setBackOverflowIds((prev) => {
      if (prev.has(id) === overflowing) return prev;
      const next = new Set(prev);
      if (overflowing) next.add(id); else next.delete(id);
      return next;
    });
  }, []);
  const handleFrontOverflowChange = useCallback((id, overflowing) => {
    setFrontOverflowIds((prev) => {
      if (prev.has(id) === overflowing) return prev;
      const next = new Set(prev);
      if (overflowing) next.add(id); else next.delete(id);
      return next;
    });
  }, []);
  // Reverse mode (answer first). Swipes still count toward normal progress.
  // Remembered per deck on this device.
  const [isReversed, setIsReversed] = useState(false);
  const reverseStorageKey = deck?.id ? `swipe_reverse_${deck.id}` : null;
  useEffect(() => {
    if (!reverseStorageKey) return;
    let cancelled = false;
    AsyncStorage.getItem(reverseStorageKey)
      .then((v) => { if (!cancelled) setIsReversed(v === 'true'); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [reverseStorageKey]);
  const toggleReversed = useCallback(() => {
    setIsReversed((prev) => {
      const next = !prev;
      if (reverseStorageKey) {
        AsyncStorage.setItem(reverseStorageKey, next ? 'true' : 'false').catch(() => {});
      }
      return next;
    });
  }, [reverseStorageKey]);

  // Text-to-speech (speaker button + voice settings sheet), see lib/speech.js.
  const { speakingCardId, handleSpeak, stopSpeaking, openVoiceSheet, voiceSheetProps } = useCardSpeech({
    deckId: deck?.id,
    cardsRef,
    flippedCardIdRef,
    isReversed,
    currentIndex,
  });

  // Called by the deck once per flip (the flip animation itself runs on the
  // UI thread). Only refs change here unless speech has to stop.
  const handleCardFlip = useCallback((index, flipped) => {
    const id = cardsRef.current[index]?.card_id ?? null;
    flippedCardIdRef.current = flipped ? id : null;
    stopSpeaking();
  }, [stopSpeaking]);

  // App bar overflow (kebab) menu: a native menu anchored to the button.
  // It lives in a setOptions closure, so actions are read through a ref.
  const moreMenuActionsRef = useRef({});

  const handleShowMore = useCallback((id) => {
    const card = cardsRef.current.find((c) => c?.card_id === id);
    if (!card) return;
    setExpandedCard(card);
    setExpandedVisible(true);
  }, []);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [reportModalAlreadyCodes, setReportModalAlreadyCodes] = useState([]);
  const [reportCardId, setReportCardId] = useState(null);
  const { showSuccess, showError } = useSnackbarHelpers();
  const isOwner = userId && deck?.user_id === userId;
  const isAnimatingRef = useRef(false);
  const SWIPE_ANIMATION_MS = 450;
  // Cards flying off right now. The card under a flying one can already be
  // swiped, so more than one can be on its way; isAnimatingRef stays true
  // until the last one has landed.
  const flightsInAirRef = useRef(0);
  const REVIEW_PROMPT_DELAY_MS = 600;
  // New cards are asked for this many cards before the loaded ones run out
  // (counted from the card on top, which can be ahead of the screen).
  const PRE_FETCH_THRESHOLD = 10;
  // Every card_id this mount has received. A known card coming back from the
  // server is only accepted as a reinsert (its last local swipe was "left").
  const seenCardIdsRef = useRef(new Set());
  const lastDirectionByCardRef = useRef(new Map());
  // The latest record_swipe; fetches and undo wait for it so the server state
  // they read already includes the swipe.
  const lastRecordPromiseRef = useRef(Promise.resolve());
  // How often due reinserts are checked; follows the server's left delay.
  const dueCheckIntervalMsRef = useRef(60000);
  // Server keeps only the last N undo snapshots per session (swipe_config).
  const undoLimitRef = useRef(10);
  const [undoDepth, setUndoDepth] = useState(0);
  const isMountedRef = useRef(true);
  const progressCachesClearedRef = useRef(false);
  const sessionCountedCardKeysRef = useRef(new Set());
  const sessionProgressCountRef = useRef(0);
  const historyStateSnapshotsRef = useRef([]);
  const [sessionProgressCount, setSessionProgressCount] = useState(0);
  const isFetchingMoreRef = useRef(false);
  const lastDueCheckAtRef = useRef(Date.now());
  const isDueCheckingRef = useRef(false);
  const hasMoreCardsRef = useRef(true);
  const reviewMilestonesRef = useRef(getReviewMilestones());
  const estimatedTotalLearnedRef = useRef(0);
  const reviewCheckInFlightRef = useRef(false);
  const reviewPromptTimeoutRef = useRef(null);
  const hasInitializedGlobalLearnedRef = useRef(false);
  const lastTriggeredMilestoneRef = useRef(null);

  // N/N is a hard boundary for this mounted swipe session.
  // Reinserted cards may exist in the local queue, but once every original
  // session card has been completed they must never become visible again.
  // A fresh mount starts a new swipe session and can fetch them again then.
  const originalFlowComplete =
    sessionTargetCount > 0 &&
    sessionProgressCount >= sessionTargetCount;

  // The loaded cards have run out but the session goes on: the next ones are
  // on their way. The deck shows its loading card instead of the end screen
  // (which flashed up and went again when the user swiped very fast).
  const [noMoreCards, setNoMoreCards] = useState(false);
  const waitingForCards = !loading
    && cards.length > 0
    && currentIndex >= cards.length
    && !originalFlowComplete
    && !noMoreCards;

  const swipeTutorialSteps = useMemo(() => ([
    {
      title: t('swipeDeck.tutorial.flipTitle', 'Kartı çevir'),
      description: t('swipeDeck.tutorial.flipDescription', 'Cevabı tahmin ettikten sonra karta dokunarak arka yüzünü görebilirsin.'),
      target: 'card',
      icon: ICONS.tapToFlip,
    },
    {
      title: t('swipeDeck.tutorial.swipeTitle', 'Kaydırarak öğren'),
      description: t('swipeDeck.tutorial.swipeLead', 'Kartın arkasını gördükten sonra kaydırarak karar ver.'),
      target: 'card',
      showSwipeHint: true,
      icon: ICONS.swipeToLearn,
      points: [
        { icon: ICONS.swipeRight, color: '#3E8E41', text: t('swipeDeck.tutorial.pointRight', 'Sağa: Öğrendim. Kart öğrenildi olur ve bu destede bir daha karşına çıkmaz.') },
        { icon: ICONS.swipeLeft, color: '#F3A14C', text: t('swipeDeck.tutorial.pointLeft', 'Sola: Tekrar Et. Kart bu oturumda birkaç kart sonra yeniden gelir.') },
      ],
    },
    {
      title: t('swipeDeck.tutorial.intervalTitle', 'Tekrar zamanını seç'),
      description: t('swipeDeck.tutorial.intervalLead', 'Seçtiğin süre boyunca kart karşına çıkmaz, bu oturumda da gelmez.'),
      target: 'interval',
      icon: ICONS.reviewInterval,
      points: [
        { icon: ICONS.repeat, color: '#F3A14C', text: t('swipeDeck.tutorial.pointShort', '10 dk · 1 saat: Az bildiğin kartlar için, sık tekrar.') },
        { icon: ICONS.time, color: '#3E8E41', text: t('swipeDeck.tutorial.pointLong', '1 gün · 1 hafta: İyi bildiğin kartlar için, seyrek tekrar.') },
      ],
    },
  ]), [t]);

  const measureTutorialTarget = useCallback((ref, setter) => {
    if (tutorialSettledRef.current) return;
    requestAnimationFrame(() => {
      if (!ref.current || !tutorialOverlayRootRef.current) return;
      tutorialOverlayRootRef.current.measureInWindow((rootX, rootY, rootWidth, rootHeight) => {
        if (!rootWidth || !rootHeight) return;
        ref.current?.measureInWindow?.((x, y, measuredWidth, measuredHeight) => {
          if (!measuredWidth || !measuredHeight) return;
          setter({
            x: x - rootX,
            y: y - rootY,
            width: measuredWidth,
            height: measuredHeight,
          });
        });
      });
    });
  }, []);

  const completeSwipeTutorial = useCallback(async () => {
    tutorialSettledRef.current = true;
    setShowSwipeTutorial(false);
    await markSwipeTutorialSeen();
  }, []);

  useEffect(() => {
    // The tutorial only needs the initial top card. Measuring/rebinding this
    // ref after every swipe makes the card subtree participate in parent
    // reconciliation for no visual reason.
    if (currentIndex !== 0 || !activeCardId) return;
    if (firstRenderedCardId !== activeCardId) {
      setFirstRenderedCardId(activeCardId);
    }
    measureTutorialTarget(cardTutorialTargetRef, setCardTargetLayout);
  }, [currentIndex, activeCardId, firstRenderedCardId, width, height, measureTutorialTarget]);

  useEffect(() => {
    if (activeCardsLength > 0) {
      measureTutorialTarget(intervalTutorialTargetRef, setIntervalTargetLayout);
    }
  }, [activeCardsLength, width, height, insets.bottom, measureTutorialTarget]);

  useEffect(() => {
    const hasWorkableCard = activeCardsLength > 0 && Boolean(activeCardId);
    const hasRenderedActiveCard = Boolean(activeCardId) && firstRenderedCardId === activeCardId;
    const isEmptyOrCompletionState = cards.length === 0 || currentIndex >= cards.length || originalFlowComplete;
    if (
      hasCheckedSwipeTutorialRef.current ||
      !chromeRevealed ||
      !hasWorkableCard ||
      !hasRenderedActiveCard ||
      isEmptyOrCompletionState
    ) return;
    hasCheckedSwipeTutorialRef.current = true;

    let isMounted = true;
    const loadSwipeTutorialState = async () => {
      const hasSeenTutorial = await hasSeenSwipeTutorial();
      if (hasSeenTutorial) tutorialSettledRef.current = true;
      if (isMounted && !hasSeenTutorial) {
        setSwipeTutorialStep(0);
        setShowSwipeTutorial(true);
      }
    };

    loadSwipeTutorialState();
    return () => {
      isMounted = false;
    };
  }, [chromeRevealed, cards.length, currentIndex, originalFlowComplete, activeCardsLength, activeCardId, firstRenderedCardId]);

  const getEffectiveLearnedEstimate = useCallback(() => {
    return learnedRuntimeState.baseLearned + learnedRuntimeState.deltaLearned;
  }, []);

  const scheduleReviewCheck = useCallback(async ({ delayMs = REVIEW_PROMPT_DELAY_MS, requireMilestoneHit = false } = {}) => {
    if (!authUserId) return;
    if (autoPlay) return;

    let estimated = getEffectiveLearnedEstimate();
    if (requireMilestoneHit) {
      const reachedMilestone = [...reviewMilestonesRef.current]
        .reverse()
        .find((m) => estimated >= m);
      if (!reachedMilestone) return;
      if (lastTriggeredMilestoneRef.current === reachedMilestone) return;
      lastTriggeredMilestoneRef.current = reachedMilestone;
    }

    if (reviewPromptTimeoutRef.current) clearTimeout(reviewPromptTimeoutRef.current);
    reviewPromptTimeoutRef.current = setTimeout(async () => {
      if (reviewCheckInFlightRef.current) return;
      reviewCheckInFlightRef.current = true;
      try {
        estimated = getEffectiveLearnedEstimate();
        estimatedTotalLearnedRef.current = estimated;
        await maybePromptForReview({
          userId: authUserId,
          totalLearned: estimated,
          allowFallback: true,
        });
      } catch (error) {
        console.error('Review eligibility check failed:', error);
      } finally {
        reviewCheckInFlightRef.current = false;
      }
    }, delayMs);
  }, [authUserId, autoPlay, getEffectiveLearnedEstimate]);

  const openReportCardModal = useCallback(async () => {
    if (!userId || !cards[currentIndex]) return;
    const currentCard = cards[currentIndex];
    try {
      const codes = await BlockService.getMyReportReasonCodesForTarget(userId, 'card', currentCard.card_id);
      setReportModalAlreadyCodes(codes || []);
      setReportCardId(currentCard.card_id);
      setReportModalVisible(true);
    } catch (e) {
      showError(t('moderation.alreadyReported', 'Zaten şikayet ettiniz') || e?.message);
    }
  }, [userId, cards, currentIndex, t, showError]);

  const handleReportModalSubmit = useCallback(async (reasonCode, reasonText) => {
    if (!userId || !reportCardId) return;
    try {
      await BlockService.reportCard(userId, reportCardId, reasonCode, reasonText);
      setReportModalVisible(false);
      setReportCardId(null);
      showSuccess(t('moderation.reportReceived', 'Şikayetiniz alındı'));
    } catch (e) {
      if (e?.code === '23505' || e?.message?.includes('unique') || e?.message?.includes('duplicate')) {
        showError(t('moderation.alreadyReportedWithThis', 'Zaten bu sebeple şikayet ettiniz'));
      } else {
        console.error('Report error:', e?.message || e);
        showError(t('common.error', 'Bir hata oluştu'));
      }
    }
  }, [userId, reportCardId, t, showSuccess, showError]);

  moreMenuActionsRef.current = {
    reverse: toggleReversed,
    voice: () => setTimeout(openVoiceSheet, 250),
    report: () => setTimeout(openReportCardModal, 250),
  };

  // The header only needs to know whether a card is showing (menu actions are
  // read through a ref), so it is not rebuilt on every swipe.
  const hasCurrentCard = !!cards[currentIndex];
  useLayoutEffect(() => {
    navigation.setOptions({
      // Header her zaman layout'ta kalsın.
      // Böylece loading -> swipe geçişinde ekran yüksekliği değişmez.
      headerShown: true,

      // Görsel AppBar yok.
      headerTransparent: true,
      headerStyle: {
        backgroundColor: 'transparent',
      },
      headerTintColor: '#FFFFFF',
      title: '',

      // The back button and the menu are there from the first frame, also
      // while the cards load; the menu goes away on the summary screen.
      headerRight: () => {
        if (!loading && !hasCurrentCard) {
          return null;
        }

        return (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 16,
              paddingHorizontal: 8,
            }}
          >
            {isReversed ? (
              <TouchableOpacity
                onPress={() => {
                  triggerHaptic('selection');
                  toggleReversed();
                }}
                activeOpacity={0.7}
                hitSlop={{ top: 15, bottom: 15, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={t('swipeDeck.reverseActive', 'Ters mod: önce cevap')}
                style={styles.reverseBadge}
              >
                <PhosphorIcon icon={ICONS.reverse} size={18} color="#FFFFFF" />
              </TouchableOpacity>
            ) : null}
            <MenuView
              actions={[
                {
                  id: 'reverse',
                  title: isReversed ? t('swipeDeck.reverseOff', 'Normal çalış') : t('swipeDeck.reverseOn', 'Ters çevir'),
                  image: menuIcon('reverse'),
                },
                isSpeechAvailable ? { id: 'voice', title: t('swipeDeck.voice.settings', 'Ses ayarları'), image: menuIcon('voice') } : null,
                !isOwner && hasCurrentCard ? { id: 'report', title: t('moderation.reportCard', 'Kartı şikayet et'), image: menuIcon('report') } : null,
              ].filter(Boolean)}
              onOpenMenu={() => triggerHaptic('selection')}
              onPressAction={({ nativeEvent }) => moreMenuActionsRef.current[nativeEvent.event]?.()}
              style={styles.headerMenuHost}
            >
              <View style={styles.headerMenuTrigger}>
                <PhosphorIcon
                  icon={ICONS.more}
                  size={24}
                  color="#FFFFFF"
                />
              </View>
            </MenuView>
          </View>
        );
      },
    });
  }, [
    navigation,
    hasCurrentCard,
    loading,
    isOwner,
    isReversed,
    toggleReversed,
    t,
  ]);

  const leftActiveColor = colors.buttonColor;
  const rightActiveColor = COUNTER_RIGHT_ACTIVE;

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  // Progress counts shown on DeckDetail / Chapters / ChapterSelector come from
  // the server RPC; after a swipe their caches are stale. Cleared once on the
  // first swipe and again on exit, before the session is closed, so a screen
  // that focuses while we leave never reads the old numbers.
  const clearDeckProgressCaches = useCallback(async () => {
    if (!deck?.id || !authUserId) return;
    await Promise.all([
      invalidateCache(`progress_deck_${deck.id}_${authUserId}`),
      invalidateCache(`progress_chapters_${deck.id}_${authUserId}`),
    ]);
    // cached card pages carry each card's learned state
    markCachedQueriesStale(`cards_deck_${deck.id}_`);
    markCachedQueriesStale(`fav_cards_${authUserId}`);
  }, [deck?.id, authUserId]);

  useEffect(() => {
    let cancelled = false;
    const fetchCards = async () => {
      setLoading(true);
      setRightCount(0);
      setLeftCount(0);
      setChapterTotal(0);
      setDoneBeforeSession(0);
      sessionLearnedCountRef.current = 0;
      totalSwipeCountRef.current = 0;
      historyRef.current = [];
      historyDirectionsRef.current = [];
      cardStatusRef.current = new Map();
      flightsInAirRef.current = 0;
      seenCardIdsRef.current = new Set();
      lastDirectionByCardRef.current = new Map();
      lastRecordPromiseRef.current = Promise.resolve();
      progressCachesClearedRef.current = false;
      setUndoDepth(0);
      sessionCountedCardKeysRef.current = new Set();
      sessionProgressCountRef.current = 0;
      historyStateSnapshotsRef.current = [];
      leftCountedCardIds.current = new Set();
      historyLeftCardIds.current = [];
      setSessionTargetCount(0);
      setCompletionSummary(null);
      setNextChapter(null);
      hasMoreCardsRef.current = true;
      setNoMoreCards(false);

      try {
        setUserId(authUserId);

        // Everything the first screen needs goes out at once: the session
        // opens in one request (id + queued count + first cards), next to the
        // deck, the favourites and the counters' starting point. The user's
        // total learned count only depends on the user.
        const shouldInitGlobalLearned = !hasInitializedGlobalLearnedRef.current || learnedRuntimeState.userId !== authUserId;
        // DeckDetail usually started these when the chapter was tapped (while
        // its sheet closed); otherwise they start here. Same requests either way
        // (services/SwipeStartLoader.js).
        const [opened, swipeConfig, fetchedLearnedCount, chapterCounts, deckData, favCardIds] = await getSwipeStart({
          userId: authUserId,
          deckId: deck.id,
          chapter,
          withLearnedCount: shouldInitGlobalLearned,
        });
        const { sessionId, targetCount, cards: rpcCards } = opened;

        if (cancelled || !isMountedRef.current) {
          // Left the screen while the session was starting: close it now,
          // nothing else would.
          endSwipeSession({ sessionId }).catch(() => { });
          return;
        }

        dueCheckIntervalMsRef.current = Math.max(15, swipeConfig.left_delay_seconds) * 1000;
        undoLimitRef.current = swipeConfig.undo_limit;
        sessionIdRef.current = sessionId;
        setSessionTargetCount(targetCount);
        paginationCursorRef.current = {
          afterSortKey: null,
          afterQueueId: null,
        };
        currentPositionCursorRef.current = {
          currentSortKey: null,
          currentQueueId: null,
        };

        if (deckData?.categories?.sort_order != null) {
          setCategorySortOrder(deckData.categories.sort_order);
        }

        favoriteIdsRef.current = new Set(favCardIds || []);
        setFavoriteIds(favoriteIdsRef.current);

        const learningCards = rpcCards.map(card => ({
          queue_id: card.queue_id,
          sort_key: card.sort_key,
          card_id: card.card_id,
          status: card.status || 'new',
          next_review: card.next_review || new Date().toISOString(),
          cards: {
            id: card.card_id,
            question: card.question,
            answer: card.answer,
            image: card.image,
            example: card.example,
            note: card.note,
            chapter_id: card.chapter_id,
          }
        }));

        if (chapterCounts) {
          // left = everything that is neither learned nor in this session
          const plannedLater = Math.max(0, chapterCounts.total - chapterCounts.learned - targetCount);
          setRightCount(chapterCounts.learned);
          setLeftCount(plannedLater);
          setChapterTotal(chapterCounts.total);
          setDoneBeforeSession(chapterCounts.learned + plannedLater);
        }

        cardsRef.current = learningCards;
        setCards(learningCards);
        prefetchCardImages(learningCards);
        currentIndexRef.current = 0;
        const lastFetchedCard = learningCards[learningCards.length - 1];
        if (lastFetchedCard) {
          paginationCursorRef.current = {
            afterSortKey: lastFetchedCard.sort_key,
            afterQueueId: lastFetchedCard.queue_id,
          };
        }
        seenCardIdsRef.current = new Set(learningCards.map(c => c.card_id));
        // Do not count the initially visible card as completed progress.
        // The header can still show 1/N separately from the completion counter.
        sessionCountedCardKeysRef.current = new Set();
        sessionProgressCountRef.current = 0;
        setSessionProgressCount(0);
        setCurrentIndex(0);

        let globalLearnedCount = getEffectiveLearnedEstimate();

        if (shouldInitGlobalLearned) {
          globalLearnedCount = fetchedLearnedCount;
          learnedRuntimeState.userId = authUserId;
          learnedRuntimeState.baseLearned = globalLearnedCount;
          learnedRuntimeState.deltaLearned = 0;
          hasInitializedGlobalLearnedRef.current = true;
        }
        estimatedTotalLearnedRef.current = globalLearnedCount;

      } catch (error) {
        console.error("Swipe sayfasında veri çekme hatası:", error.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchCards();
    return () => { cancelled = true; };
  }, [deck.id, chapter?.id]);

  useEffect(() => {
    return () => {
      if (reviewPromptTimeoutRef.current) clearTimeout(reviewPromptTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    let flushed = false;
    const handleExit = async () => {
      if (flushed) return;
      flushed = true;
      // a card swiped just now is stored like any other
      deckFlushRef.current?.();
      await clearDeckProgressCaches();
      const activeSessionId = sessionIdRef.current;
      if (activeSessionId) {
        sessionIdRef.current = null;
        // Wait for the last swipe so it isn't lost when the queue is deleted.
        await lastRecordPromiseRef.current;
        // A failed end is harmless: the next session start removes this
        // user's open sessions and the hourly cleanup catches the rest.
        endSwipeSession({ sessionId: activeSessionId }).catch((err) => {
          if (__DEV__) console.warn('endSwipeSession failed:', err?.message);
        });
      }
    };
    const unsubscribe = navigation.addListener('blur', handleExit);
    return () => {
      unsubscribe();
      handleExit();
    };
  }, [navigation, clearDeckProgressCaches]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const onHardwareBack = () => {
      deckFlushRef.current?.();
      if (isAnimatingRef.current) return true;
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onHardwareBack);
    return () => sub.remove();
  }, []);

  // A single UI-thread shared value mirrors the active card's horizontal swipe.
  // During the gesture we never preview the next numeric value: the relevant
  // counter shows its existing icon instead, while the real number stays hidden.
  // When the swipe finishes, only the real React count changes. No second
  // post-swipe counter animation is triggered.
  const activeSwipeX = useSharedValue(0);

  // The swipe itself drives the counter color/icon; a new number rolls in
  // (publishCounters).

  // The middle number and the bar run over the whole chapter: the cards dealt
  // with before this session come first (offset), then the session's own
  // progress. The session is exactly the chapter's remaining cards, so they end
  // at total/total. Without the chapter counts they fall back to the session.
  // Taken from the counters themselves (not the chapter total), so the middle
  // number always equals left + right (+1 for a card not counted yet), even if
  // the server's counts and the session ever disagree. With consistent data
  // progressTotal is the chapter total.
  const progressOffset = chapterTotal > 0 ? doneBeforeSession : 0;
  const progressTotal = progressOffset + sessionTargetCount;

  // The progress bar's fill (0..1) and its shimmer, drawn by
  // SwipeBottomControls. Both are set in publishCounters.
  const progressValue = useSharedValue(0);
  const shimmerTranslate = useSharedValue(-1);
  const shownProgressRef = useRef(0);

  // Original-session progress is keyed ONLY by card_id.
  // A reinsert may receive a new queue_id, but it is still the same card.
  // Therefore queue_id must never determine whether progress advances.
  const getSessionProgressCardKey = useCallback((card) => {
    if (!card?.card_id) return null;
    return `card:${String(card.card_id)}`;
  }, []);

  const queueKey = (c) => (c?.queue_id != null ? String(c.queue_id) : String(c?.card_id || ''));

  // (sort_key, queue_id) order, the server's queue order.
  const compareQueuePosition = (a, b) => {
    const ak = Number(a?.sort_key);
    const bk = Number(b?.sort_key);
    if (ak !== bk) return ak - bk;
    return Number(a?.queue_id ?? 0) - Number(b?.queue_id ?? 0);
  };

  const toLearningCard = (card) => ({
    queue_id: card.queue_id,
    sort_key: card.sort_key,
    card_id: card.card_id,
    status: card.status || 'new',
    next_review: card.next_review || new Date().toISOString(),
    cards: {
      id: card.card_id,
      question: card.question,
      answer: card.answer,
      image: card.image,
      example: card.example,
      note: card.note,
      chapter_id: card.chapter_id,
    },
  });

  const normalizeIncomingCards = useCallback((incomingCards) => {
    if (!Array.isArray(incomingCards) || incomingCards.length === 0) return [];
    const unique = new Map();
    incomingCards.forEach((card) => {
      const key = queueKey(card);
      if (!key || unique.has(key)) return;
      unique.set(key, card);
    });
    return [...unique.values()];
  }, []);

  const mergeIncomingCardsNow = useCallback((incomingCards) => {
    const normalized = normalizeIncomingCards(incomingCards);
    if (normalized.length === 0) return;

    const prev = cardsRef.current;
    const activeIndex = Math.min(Math.max(currentIndexRef.current, 0), prev.length - 1);
    const safeActiveIndex = prev.length > 0 ? activeIndex : -1;
    const consumed = safeActiveIndex >= 0 ? prev.slice(0, safeActiveIndex + 1) : [];
    const upcoming = safeActiveIndex >= 0 ? prev.slice(safeActiveIndex + 1) : [...prev];

    // A card already waiting in the upcoming queue is never added twice.
    const upcomingCardIds = new Set(upcoming.map((c) => c?.card_id).filter(Boolean));
    const cardsToMerge = normalized.filter((c) => c?.card_id && !upcomingCardIds.has(c.card_id));
    if (cardsToMerge.length === 0) return;

    // Each card goes to its server position (sort_key) instead of the end of
    // the loaded batch; that is where the server put a reinserted card. The
    // immediate next card stays protected so it can't be swapped under the
    // active one for a frame.
    const protectedNext = upcoming.slice(0, 1);
    const rest = upcoming.slice(1);
    cardsToMerge.sort(compareQueuePosition).forEach((card) => {
      const at = rest.findIndex((c) => compareQueuePosition(c, card) > 0);
      if (at === -1) rest.push(card); else rest.splice(at, 0, card);
    });

    const merged = [...consumed, ...protectedNext, ...rest];
    cardsRef.current = merged;
    setCards(merged);
    prefetchCardImages(merged);
  }, [normalizeIncomingCards, prefetchCardImages]);

  const commitIncomingCards = useCallback((incomingCards) => {
    // Never mutate the visible queue after the original session reaches N/N.
    // Late network responses/reinsert checks can otherwise append cards to a
    // completed mount even though the completion screen is already active.
    if (sessionTargetCount > 0 && sessionProgressCountRef.current >= sessionTargetCount) {
      return;
    }

    const normalized = normalizeIncomingCards(incomingCards);
    if (normalized.length === 0) return;

    // The cards wait in a list and go in when nothing is moving (a card
    // flying off, a flip): adding them draws the screen again.
    const current = normalizeIncomingCards(pendingIncomingCardsRef.current);
    const existing = new Set(current.map(queueKey).filter(Boolean));
    pendingIncomingCardsRef.current = [
      ...current,
      ...normalized.filter((c) => {
        const key = queueKey(c);
        if (!key || existing.has(key)) return false;
        existing.add(key);
        return true;
      }),
    ];
    flushPendingIncomingCardsRef.current?.();
  }, [normalizeIncomingCards, sessionTargetCount]);

  const flushPendingIncomingCards = useCallback(() => {
    if (sessionTargetCount > 0 && sessionProgressCountRef.current >= sessionTargetCount) {
      // Completed mounts must not reveal delayed reinserts.
      pendingIncomingCardsRef.current = [];
      return;
    }
    if (isAnimatingRef.current) return;
    if (pendingIncomingCardsRef.current.length === 0) return;
    // Adding cards draws the screen again: not in the middle of a flip.
    const flipLeft = swipeDeckRef.current?.flipTimeLeft?.() ?? 0;
    if (flipLeft > 0) {
      if (incomingFlushTimerRef.current) clearTimeout(incomingFlushTimerRef.current);
      incomingFlushTimerRef.current = setTimeout(() => {
        incomingFlushTimerRef.current = null;
        if (isMountedRef.current) flushPendingIncomingCardsRef.current?.();
      }, flipLeft + 20);
      return;
    }

    const pending = pendingIncomingCardsRef.current;
    pendingIncomingCardsRef.current = [];
    mergeIncomingCardsNow(pending);
  }, [mergeIncomingCardsNow, sessionTargetCount]);
  flushPendingIncomingCardsRef.current = flushPendingIncomingCards;

  // Sorts one next_cards response into what this mount should show, and moves
  // the pagination cursor. Rules:
  // - A card_id never seen before is a normal page row: it is accepted, and
  //   only these rows move the cursor (the cursor never goes backwards).
  // - A known card_id is accepted only as a server reinsert, i.e. when its
  //   last local swipe was "left". Anything else (a stale row after a right
  //   swipe or a skip) is dropped. This is what stops cards from repeating.
  const ingestServerRows = useCallback((rows) => {
    let next = paginationCursorRef.current;
    const accepted = [];
    (rows || []).forEach((row) => {
      if (!row?.card_id) return;
      if (seenCardIdsRef.current.has(row.card_id)) {
        if (lastDirectionByCardRef.current.get(row.card_id) !== 'left') return;
        lastDirectionByCardRef.current.delete(row.card_id); // one reinsert per left swipe
        accepted.push(toLearningCard(row));
        return;
      }
      seenCardIdsRef.current.add(row.card_id);
      accepted.push(toLearningCard(row));
      const isAhead = next.afterSortKey == null
        || compareQueuePosition(row, { sort_key: next.afterSortKey, queue_id: next.afterQueueId }) > 0;
      if (isAhead) next = { afterSortKey: row.sort_key, afterQueueId: row.queue_id };
    });
    paginationCursorRef.current = next;
    return accepted;
  }, []);

  const fetchMoreCards = useCallback(async () => {
    if (sessionTargetCount > 0 && sessionProgressCountRef.current >= sessionTargetCount) return;
    if (isFetchingMoreRef.current || !userId || !sessionIdRef.current || !hasMoreCardsRef.current) return;
    isFetchingMoreRef.current = true;
    try {
      // Read the queue only after the latest swipe is stored (a right-swiped
      // card must already be gone from it).
      await lastRecordPromiseRef.current;
      if (!sessionIdRef.current) return;
      const moreCards = await getSwipeSessionNextCards({
        sessionId: sessionIdRef.current,
        afterSortKey: paginationCursorRef.current.afterSortKey,
        afterQueueId: paginationCursorRef.current.afterQueueId,
        currentSortKey: currentPositionCursorRef.current.currentSortKey,
        currentQueueId: currentPositionCursorRef.current.currentQueueId,
        limit: SESSION_BATCH_LIMIT,
      });
      lastDueCheckAtRef.current = Date.now();
      if (!isMountedRef.current) return;

      if (moreCards.length === 0) {
        hasMoreCardsRef.current = false;
        setNoMoreCards(true);
        return;
      }
      const newCards = ingestServerRows(moreCards);
      if (newCards.length > 0) commitIncomingCards(newCards);
    } catch (error) {
      console.error('Error fetching more cards:', error);
    } finally {
      isFetchingMoreRef.current = false;
    }
  }, [userId, commitIncomingCards, ingestServerRows, sessionTargetCount]);

  useEffect(() => {
    if (loading || currentIndex === 0) return;
    const remaining = cards.length - currentIndex;
    if (remaining <= PRE_FETCH_THRESHOLD && hasMoreCardsRef.current) {
      fetchMoreCards();
    }
  }, [currentIndex, cards.length, loading, fetchMoreCards]);

  // Waiting for cards: ask again every few seconds (a request may fail).
  useEffect(() => {
    if (!waitingForCards) return undefined;
    const timer = setInterval(() => {
      fetchMoreCards();
      flushPendingIncomingCardsRef.current?.();
    }, 3000);
    return () => clearInterval(timer);
  }, [fetchMoreCards, waitingForCards]);

  const checkDueReinserts = useCallback(async () => {
    if (sessionTargetCount > 0 && sessionProgressCountRef.current >= sessionTargetCount) return;
    if (isDueCheckingRef.current) return;
    if (!sessionIdRef.current) return;
    if (isFetchingMoreRef.current) return;
    if (Date.now() - lastDueCheckAtRef.current < dueCheckIntervalMsRef.current) return;

    isDueCheckingRef.current = true;
    try {
      const dueCards = await getSwipeSessionNextCards({
        sessionId: sessionIdRef.current,
        afterSortKey: paginationCursorRef.current.afterSortKey,
        afterQueueId: paginationCursorRef.current.afterQueueId,
        currentSortKey: currentPositionCursorRef.current.currentSortKey,
        currentQueueId: currentPositionCursorRef.current.currentQueueId,
        limit: 5,
      });
      lastDueCheckAtRef.current = Date.now();
      if (!isMountedRef.current) return;

      const newCards = ingestServerRows(dueCards);
      if (newCards.length > 0) commitIncomingCards(newCards);
    } catch (error) {
      console.error('Error checking due reinserts:', error);
    } finally {
      isDueCheckingRef.current = false;
    }
  }, [commitIncomingCards, ingestServerRows, sessionTargetCount]);

  // One retry for a dropped request. "Queue item not found" is final (the card
  // is no longer in this session), so it is not retried.
  const recordSwipeWithRetry = async (args) => {
    try {
      await recordSwipeSessionSwipe(args);
    } catch (error) {
      if (String(error?.message || '').includes('Queue item not found')) {
        if (__DEV__) console.warn('record_swipe skipped:', error.message);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 800));
      try {
        await recordSwipeSessionSwipe(args);
      } catch (retryError) {
        console.error('Failed to record swipe session swipe:', retryError?.message);
      }
    }
  };

  // ---- Counters, ahead of the screen ----
  // The screen's state (counts, progress, currentIndex) changes some time
  // after a card has flown off. The counters show a swipe already when the
  // card is let go: the screen's last state plus the cards it has not caught
  // up with. They are shared values (see RingNumber), so that renders nothing.
  const leftShown = useSharedValue(0);
  const rightShown = useSharedValue(0);
  const middleShown = useSharedValue(0);
  const reinsertedShown = useSharedValue(0);
  // Cards let go that the screen has not caught up with, in release order:
  // { index, cardId, key, direction, left, right, addsProgress }.
  const flightsListRef = useRef([]);
  // The screen's state as last rendered, and what the counters last showed.
  const committedCountsRef = useRef(null);
  const publishedCountsRef = useRef(null);

  // The counters for a screen state `c` plus the cards let go since.
  const computeCounters = useCallback((c, flights, cardList) => {
    let { left, right, progress } = c;
    flights.forEach((f) => {
      left += f.left;
      right += f.right;
      if (f.addsProgress) progress += 1;
    });
    if (c.target > 0) progress = Math.min(c.target, progress);

    // The card on top: the one after the last card let go.
    const topIndex = flights.length > 0 ? flights[flights.length - 1].index + 1 : c.currentIndex;
    const top = cardList[topIndex];
    const topKey = top?.card_id ? `card:${String(top.card_id)}` : null;
    const topCounted = topKey
      ? sessionCountedCardKeysRef.current.has(topKey) || flights.some((f) => f.key === topKey)
      : true;
    const cardNumber = c.target > 0 ? Math.min(c.target, progress + (topCounted ? 0 : 1)) : progress;
    const reinserted = Boolean(top?.card_id) && (
      leftCountedCardIds.current.has(top.card_id)
      || flights.some((f) => f.cardId === top.card_id && f.direction !== 'right')
    );

    return {
      left: Math.max(0, left),
      right: Math.max(0, right),
      middle: c.offset + cardNumber,
      reinserted,
      progress,
    };
  }, []);

  const publishCounters = useCallback(() => {
    const c = committedCountsRef.current;
    if (!c) return;
    const flights = flightsListRef.current.filter((f) => f.index >= c.currentIndex);
    const next = computeCounters(c, flights, cardsRef.current);
    const last = publishedCountsRef.current;
    publishedCountsRef.current = next;

    // A number that changes rolls to its new value (see RingValue).
    const roll = (position, value) => {
      position.value = last ? withTiming(value, ROLL_TIMING) : value;
    };
    if (!last || last.left !== next.left) roll(leftShown, next.left);
    if (!last || last.right !== next.right) roll(rightShown, next.right);
    if (!last || last.middle !== next.middle) roll(middleShown, next.middle);
    if (!last || last.reinserted !== next.reinserted) {
      reinsertedShown.value = last
        ? withTiming(next.reinserted ? 1 : 0, { duration: 180 })
        : (next.reinserted ? 1 : 0);
    }

    // empty while loading, then it slides to its place with the cards
    const shown = c.revealed && c.total > 0 ? Math.min(1, (c.offset + next.progress) / c.total) : 0;
    if (shown !== shownProgressRef.current) {
      const grew = shown > shownProgressRef.current;
      shownProgressRef.current = shown;
      progressValue.value = withTiming(shown, { duration: 500 });
      if (grew && shown > 0) {
        shimmerTranslate.value = -1;
        shimmerTranslate.value = withTiming(2, { duration: 900, easing: Easing.inOut(Easing.quad) });
      }
    }
  }, [
    computeCounters, leftShown, middleShown, progressValue,
    reinsertedShown, rightShown, shimmerTranslate,
  ]);

  // What this render shows. After every render it becomes the base the
  // counters count from, and the cards the screen has caught up with are
  // dropped from the list.
  const drawnCounts = {
    left: leftCount,
    right: rightCount,
    progress: sessionProgressCount,
    target: sessionTargetCount,
    currentIndex,
    offset: progressOffset,
    total: progressTotal,
    revealed: chromeRevealed,
  };
  const drawnMiddle = computeCounters(drawnCounts, [], cards).middle;
  useLayoutEffect(() => {
    committedCountsRef.current = drawnCounts;
    flightsListRef.current = flightsListRef.current.filter((f) => f.index >= currentIndex);
    publishCounters();
  });

  const handleSwipe = useCallback(async (cardIndex, direction, meta = null) => {
    if (showSwipeTutorial) return;

    const sourceCards = cardsRef.current;
    const card = sourceCards[cardIndex];
    if (!card) return;

    const actualDirection = meta?.type === 'skip' ? 'skip' : direction;
    const actualSkipMinutes = meta?.skipMinutes ?? null;
    const swipedCardId = card.card_id;

    // The custom deck has already completed the off-screen animation.
    // Only now does React advance the logical index, so the preview card
    // becomes active without a second swiper/index reconciliation step.
    const nextIndex = cardIndex + 1;
    currentIndexRef.current = nextIndex;
    setCurrentIndex(nextIndex);
    // The next card may already have been flipped while this one flew off.
    if (flippedCardIdRef.current === swipedCardId) flippedCardIdRef.current = null;
    isAnimatingRef.current = flightsInAirRef.current > 0;

    const prevStatus = cardStatusRef.current.get(swipedCardId) ?? 'new';
    const nextStatus = actualDirection === 'right' ? 'learned' : 'learning';
    const counterChange = {
      cardId: swipedCardId,
      prevStatus,
      left: (nextStatus === 'learning' ? 1 : 0) - (prevStatus === 'learning' ? 1 : 0),
      right: (nextStatus === 'learned' ? 1 : 0) - (prevStatus === 'learned' ? 1 : 0),
    };
    cardStatusRef.current.set(swipedCardId, nextStatus);

    // Undo record of this swipe: only what it changes (copying every set on
    // each swipe grew with the session and slowed long sessions down).
    const snapshot = {
      counterChange,
      prevSessionProgressCount: sessionProgressCountRef.current,
      addedSessionKey: null,
      addedLeftCountedId: null,
      pushedHistoryLeft: false,
    };
    historyStateSnapshotsRef.current.push(snapshot);
    if (historyStateSnapshotsRef.current.length > undoLimitRef.current) {
      historyStateSnapshotsRef.current.shift();
    }

    // Only the first swipe of a queue entry advances the original-session
    // progress. Reinserted cards keep the same key, so they do not advance it.
    const sessionProgressKey = getSessionProgressCardKey(card);
    const isAlreadyCountedInSession = sessionProgressKey
      ? sessionCountedCardKeysRef.current.has(sessionProgressKey)
      : false;

    if (sessionProgressKey && !isAlreadyCountedInSession) {
      sessionCountedCardKeysRef.current.add(sessionProgressKey);
      snapshot.addedSessionKey = sessionProgressKey;
    }

    const nextProgressCount = sessionProgressKey && !isAlreadyCountedInSession
      ? Math.min(
        sessionTargetCount > 0 ? sessionTargetCount : Number.MAX_SAFE_INTEGER,
        sessionCountedCardKeysRef.current.size,
      )
      : sessionProgressCountRef.current;

    sessionProgressCountRef.current = nextProgressCount;
    setSessionProgressCount(nextProgressCount);

    if (sessionTargetCount > 0 && nextProgressCount >= sessionTargetCount) {
      // N/N is the terminal point for this mount. Any reinserted cards already
      // present in the local array remain inaccessible because the render path
      // switches to the completion screen immediately.
      hasMoreCardsRef.current = false;
      pendingIncomingCardsRef.current = [];
    }

    // Update the visible counter immediately when the swipe commits.
    // Do this before the async server write so the icon never falls back to
    // the previous number for a frame after the card leaves.
    if (counterChange.left) setLeftCount((prev) => Math.max(0, prev + counterChange.left));
    if (counterChange.right) setRightCount((prev) => Math.max(0, prev + counterChange.right));
    if (actualDirection === 'right') {
      sessionLearnedCountRef.current += 1;
      learnedRuntimeState.deltaLearned += 1;
      estimatedTotalLearnedRef.current += 1;
      scheduleReviewCheck({ delayMs: REVIEW_PROMPT_DELAY_MS, requireMilestoneHit: true });
    } else if (actualDirection === 'left' || actualDirection === 'skip') {
      if (actualDirection === 'left') {
        historyLeftCardIds.current.push(card.card_id);
        snapshot.pushedHistoryLeft = true;
      }
      if (!leftCountedCardIds.current.has(card.card_id)) {
        leftCountedCardIds.current.add(card.card_id);
        snapshot.addedLeftCountedId = card.card_id;
      }
    }

    if (!userId) return;

    historyRef.current.push(cardIndex);
    historyDirectionsRef.current.push(actualDirection);
    if (historyRef.current.length > undoLimitRef.current) {
      historyRef.current.shift();
      historyDirectionsRef.current.shift();
    }
    totalSwipeCountRef.current += 1;
    currentPositionCursorRef.current = {
      currentSortKey: card.sort_key,
      currentQueueId: card.queue_id,
    };

    lastDirectionByCardRef.current.set(card.card_id, actualDirection);
    setUndoDepth((d) => Math.min(d + 1, undoLimitRef.current));

    // Swipes are stored strictly in order; fetches and undo wait on this chain.
    const recordArgs = {
      sessionId: sessionIdRef.current,
      cardId: card.card_id,
      direction: actualDirection,
      skipMinutes: actualSkipMinutes,
    };
    lastRecordPromiseRef.current = lastRecordPromiseRef.current
      .then(() => recordSwipeWithRetry(recordArgs))
      .catch(() => { });
    // A new session start (next chapter, or this deck again) waits for this
    // save: starting a session deletes this one, and an unsaved swipe with it.
    markSwipeSaving(lastRecordPromiseRef.current);
    await lastRecordPromiseRef.current;

    if (!progressCachesClearedRef.current) {
      progressCachesClearedRef.current = true;
      clearDeckProgressCaches();
    }
    if (!isMountedRef.current) return;

    checkDueReinserts();
    requestAnimationFrame(() => {
      flushPendingIncomingCards();
    });
  }, [
    checkDueReinserts,
    clearDeckProgressCaches,
    flushPendingIncomingCards,
    getSessionProgressCardKey,
    scheduleReviewCheck,
    sessionTargetCount,
    showSwipeTutorial,
    userId,
  ]);

  // A card was let go and is flying off (the swipe itself is handled when it
  // has landed, in handleSwipe).
  const handleSwipeStart = useCallback((cardIndex, direction, meta = null) => {
    if (showSwipeTutorial) return;
    flightsInAirRef.current += 1;
    isAnimatingRef.current = true;

    const actualDirection = meta?.type === 'skip' ? 'skip' : direction;
    if (actualDirection === 'left') {
      triggerHaptic('selection');
    } else if (actualDirection === 'right') {
      triggerHaptic('light');
    }
    // the card that is read aloud is leaving
    stopSpeaking();
    // Running low on loaded cards (counted from the new top card): ask for
    // more now, not when the screen catches up.
    if (cardsRef.current.length - (cardIndex + 1) <= PRE_FETCH_THRESHOLD && hasMoreCardsRef.current) {
      fetchMoreCards();
    }

    // The same counting as handleSwipe, worked out ahead for the counters.
    const card = cardsRef.current[cardIndex];
    if (!card?.card_id) return;
    const earlier = flightsListRef.current.filter((f) => f.index < cardIndex);
    const earlierSame = [...earlier].reverse().find((f) => f.cardId === card.card_id);
    const prevStatus = earlierSame
      ? (earlierSame.direction === 'right' ? 'learned' : 'learning')
      : (cardStatusRef.current.get(card.card_id) ?? 'new');
    const nextStatus = actualDirection === 'right' ? 'learned' : 'learning';
    const key = `card:${String(card.card_id)}`;
    flightsListRef.current = [
      ...flightsListRef.current.filter((f) => f.index !== cardIndex),
      {
        index: cardIndex,
        cardId: card.card_id,
        key,
        direction: actualDirection,
        left: (nextStatus === 'learning' ? 1 : 0) - (prevStatus === 'learning' ? 1 : 0),
        right: (nextStatus === 'learned' ? 1 : 0) - (prevStatus === 'learned' ? 1 : 0),
        addsProgress: !sessionCountedCardKeysRef.current.has(key) && !earlier.some((f) => f.key === key),
      },
    ].sort((a, b) => a.index - b.index);
    publishCounters();
  }, [fetchMoreCards, publishCounters, showSwipeTutorial, stopSpeaking]);

  // A drag that sprang back, or (flightAborted) a flight that was cut short.
  const handleSwipeCancelled = useCallback((cardIndex, flightAborted = false) => {
    if (flightAborted) {
      flightsInAirRef.current = Math.max(0, flightsInAirRef.current - 1);
      flightsListRef.current = flightsListRef.current.filter((f) => f.index !== cardIndex);
      publishCounters();
    }
    isAnimatingRef.current = flightsInAirRef.current > 0;
  }, [publishCounters]);

  const handleSkip = useCallback((minutes) => {
    if (showSwipeTutorial) return;
    deckFlushRef.current?.();
    if (isAnimatingRef.current) return;
    if (!cardsRef.current[currentIndexRef.current]) return;
    if (!userId) return;
    swipeDeckRef.current?.swipeLeft({ type: 'skip', skipMinutes: minutes });
  }, [showSwipeTutorial, userId]);

  const handleUndo = async () => {
    if (showSwipeTutorial) return;
    deckFlushRef.current?.();
    if (undoDisabled || historyRef.current.length === 0 || undoDepth === 0 || !sessionIdRef.current) return;
    if (isAnimatingRef.current) return;

    setUndoDisabled(true);
    flippedCardIdRef.current = null;
    stopSpeaking();

    // Keep the local deck intact. Swiping advances currentIndex; it does not
    // remove cards from `cards`, so the server-side undo only needs the UI to
    // move back to the historical index. Re-fetching the whole queue here was
    // desynchronizing the mounted SwipeCardDeck slots and could leave a blank
    // card after repeated Undo operations.
    const lastIndex = historyRef.current[historyRef.current.length - 1];
    const undoneCard = cardsRef.current[lastIndex] || cards[lastIndex];
    const lastDirection = historyDirectionsRef.current[historyDirectionsRef.current.length - 1];

    try {
      // The swipe being undone must be stored first, or the server would undo
      // the one before it.
      await lastRecordPromiseRef.current;
      const result = await undoLastSwipe({ sessionId: sessionIdRef.current });
      if (result?.success === false && result?.reason === 'empty_stack') {
        setUndoDepth(0);
        return;
      }
      setUndoDepth((d) => Math.max(0, d - 1));
      if (undoneCard?.card_id) {
        lastDirectionByCardRef.current.delete(undoneCard.card_id);
        // A reinserted copy of this card may already wait further down the
        // local queue; the server just moved it back, so drop the copy.
        const before = cardsRef.current;
        const pruned = before.filter((c, i) => i <= lastIndex || c?.card_id !== undoneCard.card_id);
        if (pruned.length !== before.length) {
          cardsRef.current = pruned;
          setCards(pruned);
        }
        pendingIncomingCardsRef.current = pendingIncomingCardsRef.current
          .filter((c) => c?.card_id !== undoneCard.card_id);
      }

      const change = lastDirection
        ? historyStateSnapshotsRef.current[historyStateSnapshotsRef.current.length - 1]?.counterChange
        : null;
      if (change) {
        if (change.left) setLeftCount((c) => Math.max(0, c - change.left));
        if (change.right) setRightCount((c) => Math.max(0, c - change.right));
        cardStatusRef.current.set(change.cardId, change.prevStatus);
      }
      if (lastDirection === 'right') {
        learnedRuntimeState.deltaLearned = Math.max(0, learnedRuntimeState.deltaLearned - 1);
        estimatedTotalLearnedRef.current = Math.max(0, estimatedTotalLearnedRef.current - 1);
        sessionLearnedCountRef.current = Math.max(0, sessionLearnedCountRef.current - 1);
      }

      if (lastDirection) {
        const previousState = historyStateSnapshotsRef.current.pop();
        if (previousState) {
          if (previousState.addedSessionKey) sessionCountedCardKeysRef.current.delete(previousState.addedSessionKey);
          if (previousState.addedLeftCountedId) leftCountedCardIds.current.delete(previousState.addedLeftCountedId);
          if (previousState.pushedHistoryLeft) historyLeftCardIds.current.pop();
          sessionProgressCountRef.current = previousState.prevSessionProgressCount;
          setSessionProgressCount(previousState.prevSessionProgressCount);
        }
        totalSwipeCountRef.current = Math.max(0, totalSwipeCountRef.current - 1);
        historyRef.current.pop();
        historyDirectionsRef.current.pop();
      }

      // Do NOT call getSwipeSessionNextCards() here and do NOT replace `cards`.
      // The current deck already contains the undone card. Moving currentIndex
      // back makes that exact existing card active again and lets
      // SwipeCardDeck's currentIndex effect reset its animation state safely.
      if (undoneCard && lastIndex >= 0 && lastIndex < cardsRef.current.length) {
        currentIndexRef.current = lastIndex;
        setCurrentIndex(lastIndex);

        // The user is now looking at the undone card. Keep the backend cursor
        // aligned with that card; the next normal swipe updates it again.
        currentPositionCursorRef.current = {
          currentSortKey: undoneCard.sort_key ?? null,
          currentQueueId: undoneCard.queue_id ?? null,
        };
      }
    } catch (error) {
      console.error('Failed to undo swipe session action:', error);
    } finally {
      setTimeout(() => {
        if (isMountedRef.current) setUndoDisabled(false);
      }, 350);
    }
  };

  // Stable handlers for the bottom controls, so they are not drawn again
  // with the rest of the screen after every swipe.
  const handleUndoRef = useRef(null);
  handleUndoRef.current = handleUndo;
  const handleUndoPress = useCallback(() => handleUndoRef.current?.(), []);
  const handleToggleAutoPlay = useCallback(() => {
    if (showSwipeTutorial) return;
    setAutoPlay((prev) => !prev);
  }, [showSwipeTutorial]);
  const handleIntervalLayout = useCallback(() => {
    measureTutorialTarget(intervalTutorialTargetRef, setIntervalTargetLayout);
  }, [measureTutorialTarget]);

  // The card has landed off the screen.
  const handleSwipeCommitted = useCallback((cardIndex, direction, meta) => {
    flightsInAirRef.current = Math.max(0, flightsInAirRef.current - 1);
    isAnimatingRef.current = flightsInAirRef.current > 0;
    handleSwipe(cardIndex, direction, meta);
  }, [handleSwipe]);

  const toggleFavorite = useCallback(async (cardId) => {
    if (!userId) return;
    const setFavorite = (favorite) => {
      const next = new Set(favoriteIdsRef.current);
      if (favorite) next.add(cardId); else next.delete(cardId);
      favoriteIdsRef.current = next;
      setFavoriteIds(next);
    };
    const wasFavorite = favoriteIdsRef.current.has(cardId);
    setFavorite(!wasFavorite);
    try {
      if (wasFavorite) {
        await removeFavoriteCard(userId, cardId);
      } else {
        await addFavoriteCard(userId, cardId);
      }
    } catch {
      setFavorite(wasFavorite);
    }
  }, [userId]);

  useEffect(() => {
    if (!autoPlay || waitingForCards) return;
    if (currentIndex >= cards.length) {
      setAutoPlay(false);
      return;
    }

    autoPlayFlipTimeout.current = setTimeout(() => {
      swipeDeckRef.current?.flip?.();
      autoPlayTimeout.current = setTimeout(() => {
        if (!isAnimatingRef.current) {
          swipeDeckRef.current?.swipeLeft();
        }
      }, 1600);
    }, 1600);

    return () => {
      if (autoPlayTimeout.current) clearTimeout(autoPlayTimeout.current);
      if (autoPlayFlipTimeout.current) clearTimeout(autoPlayFlipTimeout.current);
    };
  }, [autoPlay, currentIndex, cards.length, waitingForCards]);

  useEffect(() => {
    return () => {
      if (autoPlayTimeout.current) clearTimeout(autoPlayTimeout.current);
      if (autoPlayFlipTimeout.current) clearTimeout(autoPlayFlipTimeout.current);
    };
  }, []);

  // Leaving the screen (finished or not) makes Home/Profile refetch today's
  // goal and streak: the swipes were counted on the server.
  useEffect(() => () => {
    if (userId) invalidateActivitySummary(userId);
  }, [userId]);

  useEffect(() => {
    const isComplete = cards.length === 0 || currentIndex >= cards.length || originalFlowComplete;
    if (!isComplete || waitingForCards || !userId || !deck?.id || !sessionIdRef.current) return;

    let cancelled = false;
    const fetchCompletionSummary = async () => {
      try {
        // a failed summary must not take the rest of the screen down
        const sessionCountsPromise = getSwipeSessionCompletionCounts(sessionIdRef.current, userId).catch(() => null);
        const hasChapterScope = Boolean(chapter?.id);
        const chapterProgressPromise = hasChapterScope
          ? getChapterProgressCounts(userId, deck.id, chapter.id)
          : Promise.resolve(null);
        const reviewsPromise = hasChapterScope
          ? getChapterFutureReviewSummary(userId, deck.id, chapter.id)
          : Promise.resolve({ nearest: null, farthest: null });
        const chaptersPromise = hasChapterScope
          ? listChapters(deck.id)
          : Promise.resolve([]);

        // Today's goal/streak after this session (fresh, bypassing the cache).
        const activityPromise = invalidateActivitySummary(userId)
          .then(() => getActivitySummary(userId, { days: 1, force: true }))
          .catch(() => null);

        const [sessionCounts, chapterProgress, reviews, chapters, activity] = await Promise.all([
          sessionCountsPromise,
          chapterProgressPromise,
          reviewsPromise,
          chaptersPromise,
          activityPromise,
        ]);
        if (cancelled) return;

        setCompletionSummary({ sessionCounts, chapterProgress, reviews, activity });
        if (hasChapterScope) {
          const chapterIndex = chapters.findIndex(item => item.id === chapter.id);
          const followingChapter = chapterIndex >= 0 ? chapters[chapterIndex + 1] : null;
          if (followingChapter) {
            const nextProgress = await getChapterProgressCounts(userId, deck.id, followingChapter.id);
            if (!cancelled) setNextChapter({ ...followingChapter, totalCards: nextProgress.total });
          }
        }
      } catch (error) {
        console.error('Error fetching completion summary:', error);
      }
    };

    fetchCompletionSummary();
    return () => { cancelled = true; };
  }, [cards.length, currentIndex, originalFlowComplete, waitingForCards, userId, deck?.id, chapter?.id]);

  const renderSwipeCard = useCallback((card, {
    isActive,
    swipeX,
    flipProgress,
    entranceProgress,
    entranceOpacity,
    cardWidth,
    cardHeight,
  } = {}) => {
    const cardId = card?.card_id;
    const gradientColors = getCategoryColors(colors, categorySortOrder);
    const isPlaceholder = !card || !card.cards;

    return (
      <View
        ref={isActive ? cardTutorialTargetRef : undefined}
        collapsable={false}
        style={styles.swiperRenderCardWrapper}
      >
        <SwipeFlipCard
          card={card}
          cardId={cardId}
          isPlaceholder={isPlaceholder}
          isActive={Boolean(isActive)}
          cardWidth={cardWidth}
          cardHeight={cardHeight}
          gradientColors={gradientColors}
          cardBackground={colors.cardBackground}
          textColor={colors.text}
          swipeX={swipeX}
          flipProgress={flipProgress}
          entranceProgress={entranceProgress}
          entranceOpacity={entranceOpacity}
          leftSwipeAccentColor={leftActiveColor}
          rightSwipeAccentColor={rightActiveColor}
          onBackOverflowChange={handleBackOverflowChange}
          onFrontOverflowChange={handleFrontOverflowChange}
          reversed={isReversed}
        />
      </View>
    );
  }, [categorySortOrder, colors.cardBackground, colors.categoryColors, colors.text, handleBackOverflowChange, handleFrontOverflowChange, isReversed, leftActiveColor, rightActiveColor]);

  const renderSwipeCardActions = useCallback((card, params = {}) => {
    // Every card drawn has its buttons: a card becomes the top one on the UI
    // thread, before this screen knows.
    const {
      swipeX,
      flipProgress,
      entranceProgress,
      entranceOpacity,
      shownIndex,
      uiActiveIndex,
      cardWidth,
    } = params;

    if (!card?.card_id) return null;

    return (
      <SwipeCardActions
        cardId={card.card_id}
        cardWidth={cardWidth}
        isFavorite={favoriteIds.has(card.card_id)}
        favoriteColor={colors.buttonColor}
        onFavoritePress={toggleFavorite}
        swipeX={swipeX}
        flipProgress={flipProgress}
        entranceProgress={entranceProgress}
        entranceOpacity={entranceOpacity}
        shownIndex={shownIndex}
        uiActiveIndex={uiActiveIndex}
        // shown (and touchable) only while the card is the one on top
        showMoreFront={frontOverflowIds.has(card.card_id)}
        showMore={backOverflowIds.has(card.card_id)}
        showMoreLabel={t('swipeDeck.showMore', 'Devamını gör')}
        onShowMorePress={handleShowMore}
        showMoreTextColor={colors.buttonColor}
        onSpeakPress={isSpeechAvailable ? handleSpeak : undefined}
        isSpeaking={speakingCardId === card.card_id}
        speakLabel={t('swipeDeck.speak', 'Sesli oku')}
        stopSpeakingLabel={t('swipeDeck.stopSpeaking', 'Okumayı durdur')}
      />
    );
  }, [backOverflowIds, colors.buttonColor, favoriteIds, frontOverflowIds, handleShowMore, handleSpeak, speakingCardId, t, toggleFavorite]);

  const placeholderColors = useMemo(
    () => getCategoryColors(colors, categorySortOrder),
    [colors, categorySortOrder],
  );

  // The report dialog and the "see more" sheet are closed nearly all the
  // time: they are not drawn again when the screen is (after every swipe).
  const reportModal = useMemo(() => (
    <ReportModal
      visible={reportModalVisible}
      onClose={() => { setReportModalVisible(false); setReportCardId(null); }}
      reportType="card"
      alreadyReportedCodes={reportModalAlreadyCodes}
      onSubmit={handleReportModalSubmit}
    />
  ), [handleReportModalSubmit, reportModalAlreadyCodes, reportModalVisible]);

  // "See more": the card's full content in the cards pages' detail sheet,
  // without actions, learning status or speech. Deck order is kept (question
  // first) even in reverse mode.
  const cardDetailSheet = useMemo(() => (
    <CardDetailSheet
      card={expandedSheetCard}
      deck={expandedSheetDeck}
      visible={expandedVisible}
      onDismiss={() => {
        setExpandedVisible(false);
        setExpandedCard(null);
      }}
      showLearningStatus={false}
      enableSpeech={false}
    />
  ), [expandedSheetCard, expandedSheetDeck, expandedVisible]);

  // While loading, the screen itself is already there (header, buttons) and a
  // placeholder deck holds the card's spot; counters and progress come in with
  // the cards.
  if (!loading && !waitingForCards && (cards.length === 0 || currentIndex >= cards.length || originalFlowComplete)) {
    return (
      <SwipeCompletionView
        isEmptyChapter={Boolean(chapter?.id) && sessionTargetCount === 0 && cards.length === 0}
        sessionLearned={sessionLearnedCountRef.current}
        sessionTargetCount={sessionTargetCount}
        totalSwipeCount={totalSwipeCountRef.current}
        completionSummary={completionSummary}
        nextChapter={nextChapter}
        onBack={() => navigation.goBack()}
        onNextChapter={() => nextChapter && navigation.replace('SwipeDeck', { deck, chapter: nextChapter })}
        colors={colors}
      />
    );
  }

  // The card whose swipe ends the session is the last one that may come to
  // the top: whatever lies under it (a card put back in the queue) must stay
  // a plain preview while it flies off. Looked for among the cards drawn,
  // because the deck can be a few swipes ahead of this screen.
  let lastSwipeableIndex = null;
  if (sessionTargetCount > 0) {
    const uncounted = new Set();
    const scanEnd = Math.min(cards.length, currentIndex + 6);
    for (let i = currentIndex; i < scanEnd; i += 1) {
      const key = getSessionProgressCardKey(cards[i]);
      if (key && !sessionCountedCardKeysRef.current.has(key)) uncounted.add(key);
      if (sessionProgressCount + uncounted.size >= sessionTargetCount) {
        lastSwipeableIndex = i;
        break;
      }
    }
  }

  return (
    <View
      ref={tutorialOverlayRootRef}
      collapsable={false}
      style={[
        styles.container,
        {
          paddingBottom: insets.bottom,
          backgroundColor: colors.background,
          // The header is transparent; the screen starts right below it.
          marginTop: headerHeight,
        }
      ]}
    >
      {/* 1. Üst Sayaç Alanı */}
      <SwipeCounterRow
        leftCount={leftCount}
        rightCount={rightCount}
        middleValue={drawnMiddle}
        total={progressTotal}
        chromeRevealed={chromeRevealed}
        leftShown={leftShown}
        rightShown={rightShown}
        middleShown={middleShown}
        reinsertedShown={reinsertedShown}
        activeSwipeX={activeSwipeX}
        cardWidthValue={cardWidthValue}
        colors={colors}
      />

      {/* 2. Orta kart alanı */}
      <SwipeCardStage
        ref={swipeDeckRef}
        style={styles.cardStage}
        showDeck={cards.length > 0 && currentIndex < cards.length && !originalFlowComplete}
        lastSwipeableIndex={lastSwipeableIndex}
        flushRef={deckFlushRef}
        cardWidthValue={cardWidthValue}
        loading={!revealed || waitingForCards}
        placeholderColors={placeholderColors}
        cards={cards}
        currentIndex={currentIndex}
        disabled={showSwipeTutorial || !chromeRevealed}
        renderCard={renderSwipeCard}
        renderCardActions={renderSwipeCardActions}
        activeSwipeX={activeSwipeX}
        onSwipeStart={handleSwipeStart}
        onSwiped={handleSwipeCommitted}
        onSwipeCancelled={handleSwipeCancelled}
        onCardFlip={handleCardFlip}
        velocityThreshold={900}
        swipeAnimationDuration={SWIPE_ANIMATION_MS}
        maxRotation={9}
      />

      {/* 3. Alt Kontroller */}
      <SwipeBottomControls
        chromeRevealed={chromeRevealed}
        colors={colors}
        onSkip={handleSkip}
        onUndo={handleUndoPress}
        undoDisabled={undoDisabled}
        autoPlay={autoPlay}
        onToggleAutoPlay={handleToggleAutoPlay}
        intervalTargetRef={intervalTutorialTargetRef}
        onIntervalLayout={handleIntervalLayout}
        progressValue={progressValue}
        shimmerTranslate={shimmerTranslate}
      />

      {showSwipeTutorial ? (
        <SwipeTutorialOverlay
          steps={swipeTutorialSteps}
          stepIndex={swipeTutorialStep}
          onStepChange={setSwipeTutorialStep}
          onComplete={completeSwipeTutorial}
          cardTargetLayout={cardTargetLayout}
          intervalTargetLayout={intervalTargetLayout}
          colors={colors}
        />
      ) : null}
      {reportModal}
      {cardDetailSheet}

      {/* Voice settings: reading speed and a voice per deck language. */}
      <VoiceSettingsSheet
        {...voiceSheetProps}
        colors={colors}
        isDarkMode={isDarkMode}
        bottomInset={insets.bottom}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  cardStage: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    marginTop: 40,
    zIndex: 1,
    elevation: 1,
    overflow: 'visible',
  },
  swiperRenderCardWrapper: {
    width: '100%',
    height: '100%',
  },
  // Dedicated action row. It stays outside the scrollable card content.
  reverseBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  // Same size as the icon: the iOS 26 bar draws its glass capsule around this.
  headerMenuHost: {
    width: 24,
    height: 24,
  },
  headerMenuTrigger: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterRow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    padding: 16,
    height: 36,
  },
  counterBoxLeft: {
    position: 'absolute',
    left: -30,
    top: 0,
    minWidth: 80,
    paddingLeft: 30,
    paddingRight: 12,
    paddingVertical: 8,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
    borderTopRightRadius: 18,
    borderBottomRightRadius: 18,
  },
  counterBoxRight: {
    position: 'absolute',
    right: -30,
    top: 0,
    minWidth: 80,
    paddingLeft: 12,
    paddingRight: 30,
    paddingVertical: 8,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
    borderTopLeftRadius: 18,
    borderBottomLeftRadius: 18,
  },
  counterNumberHost: {
    position: 'relative',
    minWidth: 18,
    minHeight: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterIconOverlay: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterText: {
    ...typography.styles.headline,
    color: '#fff',
    textAlign: 'center',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  // On tablets the controls stay near the card's width instead of spanning
  // the whole screen.
  bottomControls: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    zIndex: 10,
    elevation: 10,
    backgroundColor: 'transparent',
    gap: 14,
  },
  horizontalButtonRow: {
    flexDirection: 'row',
    width: '93%',
    alignSelf: 'center',
    borderRadius: 12,
    overflow: 'hidden',
  },
  horizontalButtonDivided: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 51,
    paddingHorizontal: 4,
    backgroundColor: 'transparent',
    borderRightWidth: 1,
    borderRightColor: '#e0e0e0',
  },
  horizontalButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 51,
    // 9.5 + 18 + 14 + 9.5 = 51: the same height as before the 16/12 text bump.
    paddingHorizontal: 4,
    backgroundColor: 'transparent',
    borderRightWidth: 0,
    borderColor: '#e0e0e0',
  },
  timeButtonTextColumn: {
    flexShrink: 1,
    alignItems: 'center',
  },
  timeButtonLabel: {
    ...typography.styles.headline,
    fontSize: 16, // between the body (15) and bodyLarge (17) steps, by request
    lineHeight: 18,
    textAlign: 'center',
  },
  timeButtonTime: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.caption,
    lineHeight: 14,
    opacity: 0.85,
    textAlign: 'center',
  },
  buttonContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'transparent',
    paddingHorizontal: 12,
    // The 48px touch targets hold ~28px icons: pull the row up by that empty
    // space so the gap above the icons looks the same as the one above the bar.
    marginTop: -10,
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
    zIndex: 30,
  },
  deckProgressBox: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    height: 36,
  },
  middleProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  // Left of the number, outside the row: the number stays centred whether
  // the mark shows or not.
  middleRepeatMark: {
    position: 'absolute',
    right: '100%',
    borderRadius: 10,
    padding: 6,
    marginRight: 10,
  },
  // A number's values lie on top of its (unseen) sizer.
  ringSizer: {
    opacity: 0,
  },
  ringValueCentered: {
    position: 'absolute',
    top: 0,
    left: -24,
    right: -24,
    textAlign: 'center',
  },
  // Room to the left for a number that has grown a digit before the box
  // (sized by the number the screen drew) catches up.
  ringValueRight: {
    position: 'absolute',
    top: 0,
    left: -40,
    right: 0,
    textAlign: 'right',
  },
  deckProgressText: {
    ...typography.styles.bodyLarge,
    fontFamily: fonts.bold,
  },
  progressBarContainer: {
    width: '91%',
    alignSelf: 'center',
    height: 3,
    borderRadius: 8,
    overflow: 'hidden',
  },
  progressBarFill: {
    width: '100%',
    height: '100%',
    borderRadius: 8,
    // keeps the shimmer on the filled part
    overflow: 'hidden',
  },
  progressBarShimmer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: '50%',
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
});