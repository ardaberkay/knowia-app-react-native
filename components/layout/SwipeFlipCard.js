import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Image } from '../ui/AppImage';
import { Text, MAX_FONT_SIZE_MULTIPLIER } from '../ui/AppText';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import Reanimated, {
  cancelAnimation,
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { typography, fontSizes, fonts, lineHeightFor  } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import PhosphorIcon from '../ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { STUDY_CORNER_LIGHT } from '../../theme/colors';

// Where the swipe's colour wash and border are drawn. On iOS they sit inside
// each face: drawn on their own over a tilted card, the border's edge came out
// jagged. On Android they sit over the faces, so a face kept as a picture
// while it turns is not drawn again on every frame of a drag.
const ACCENT_IN_FACES = Platform.OS === 'ios';

const PERSPECTIVE = 1200;
const ENTRANCE_OFFSET = 8;
const ENTRANCE_SCALE = 0.96;

// '#RRGGBB' / '#RGB' -> 'rgba(r,g,b,a)'. Falls back to the input for other formats.
function withAlpha(color, alpha) {
  if (typeof color !== 'string' || color[0] !== '#') return color;
  let hex = color.slice(1);
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (hex.length !== 6 && hex.length !== 8) return color;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function SwipeFlipCard({
  card,
  cardId,
  isPlaceholder = false,
  isActive = true,
  cardWidth,
  cardHeight,
  gradientColors,
  cardBackground,
  textColor,
  swipeX,
  leftSwipeAccentColor = '#F98A21',
  rightSwipeAccentColor = '#3e8e41',
  flipProgress: externalFlipProgress = null,
  entranceProgress: externalEntranceProgress = null,
  entranceOpacity: externalEntranceOpacity = null,
  // Shared value the card writes what of its text does not fit into
  // (1: front, 2: back), for the "see more" button (SwipeCardActions).
  overflowFlags = null,
  reversed = false,
}) {
  const { t } = useTranslation();
  // Reverse mode: answer on the front, question (+ image) on the back.
  const frontText = reversed ? card?.cards?.answer : card?.cards?.question;
  const frontImage = reversed ? null : card?.cards?.image;
  const backPrimaryText = reversed ? card?.cards?.question : card?.cards?.answer;
  const backImage = reversed ? card?.cards?.image : null;
  // Back face is not scrollable (scrolling fights the swipe/tap gestures).
  // Instead we measure whether the content fits and let the parent show a
  // "see more" affordance that opens the full content.
  // The measured heights live in refs and only the outcome is state, so a
  // card whose content fits (nearly all of them) is not rendered again after
  // it has been measured.
  const backHeightsRef = useRef({ viewport: 0, content: 0 });
  const [isBackOverflowing, setIsBackOverflowing] = useState(false);
  const measureBack = useCallback((key, height) => {
    const heights = backHeightsRef.current;
    heights[key] = height;
    setIsBackOverflowing(heights.viewport > 0 && heights.content > heights.viewport + 1);
  }, []);
  const handleBackViewportLayout = useCallback((e) => measureBack('viewport', e.nativeEvent.layout.height), [measureBack]);
  const handleBackContentLayout = useCallback((e) => measureBack('content', e.nativeEvent.layout.height), [measureBack]);


  // Front face, same idea in two steps: text that doesn't fit first drops to
  // a smaller size; if it still doesn't fit, the parent shows "see more".
  // The content's height is kept with the text size it was measured at: a
  // height from the other size must not decide anything.
  const frontHeightsRef = useRef({ viewport: 0, content: 0, contentCompact: false });
  const frontCompactRef = useRef(false);
  const [frontCompact, setFrontCompact] = useState(false);
  const [isFrontOverflowing, setIsFrontOverflowing] = useState(false);
  const judgeFront = useCallback(() => {
    const heights = frontHeightsRef.current;
    if (heights.contentCompact !== frontCompactRef.current) return; // measured at the other size
    const doesNotFit = heights.viewport > 0 && heights.content > heights.viewport + 1;
    if (frontCompactRef.current) {
      setIsFrontOverflowing(doesNotFit);
    } else if (doesNotFit) {
      frontCompactRef.current = true;
      setFrontCompact(true);
    }
  }, []);
  const handleFrontViewportLayout = useCallback((e) => {
    frontHeightsRef.current.viewport = e.nativeEvent.layout.height;
    judgeFront();
  }, [judgeFront]);
  const handleFrontContentLayout = useCallback((e) => {
    frontHeightsRef.current.content = e.nativeEvent.layout.height;
    frontHeightsRef.current.contentCompact = frontCompact;
    judgeFront();
  }, [frontCompact, judgeFront]);

  // Other text or another card size: measure again from the normal size.
  useEffect(() => {
    frontCompactRef.current = false;
    setFrontCompact(false);
    setIsFrontOverflowing(false);
  }, [frontText, frontImage, cardWidth, cardHeight]);

  // Written straight to the UI thread: nothing else renders for it.
  useEffect(() => {
    if (isPlaceholder || !cardId || !overflowFlags) return;
    overflowFlags.value = (isFrontOverflowing ? 1 : 0) | (isBackOverflowing ? 2 : 0);
  }, [cardId, isBackOverflowing, isFrontOverflowing, isPlaceholder, overflowFlags]);

  const backFadeColors = useMemo(() => {
    const base = gradientColors?.[gradientColors.length - 1] || '#7A5F3A';
    return [withAlpha(base, 0), withAlpha(base, 0.92), base];
  }, [gradientColors]);
  // The deck owns these shared values when the card is rendered inside the
  // swipe stack, allowing the card and its action row to animate together.
  // Local values remain as a safe fallback for standalone usage.
  const localFlipProgress = useSharedValue(0);
  const localEntranceProgress = useSharedValue(0);
  const localEntranceOpacity = useSharedValue(0);
  const flipProgress = externalFlipProgress || localFlipProgress;
  const entranceProgress = externalEntranceProgress || localEntranceProgress;
  const entranceOpacity = externalEntranceOpacity || localEntranceOpacity;

  useEffect(() => {
    cancelAnimation(flipProgress);
    flipProgress.value = 0;

    if (!externalEntranceProgress || !externalEntranceOpacity) {
      cancelAnimation(entranceProgress);
      cancelAnimation(entranceOpacity);
      entranceProgress.value = 0;
      entranceOpacity.value = 0;
    }
  }, [cardId, entranceOpacity, entranceProgress, externalEntranceOpacity, externalEntranceProgress, flipProgress]);

  useEffect(() => {
    if (externalEntranceProgress || externalEntranceOpacity) return;

    cancelAnimation(entranceProgress);
    cancelAnimation(entranceOpacity);

    if (!isActive || isPlaceholder) {
      entranceProgress.value = 0;
      entranceOpacity.value = 0;
      return;
    }

    // Standalone fallback: the deck normally owns this timeline.
    entranceProgress.value = withSpring(1, {
      damping: 10,
      stiffness: 240,
      mass: 0.55,
      overshootClamping: false,
    });
    entranceOpacity.value = withTiming(1, {
      duration: 60,
      easing: Easing.out(Easing.quad),
    });
  }, [entranceOpacity, entranceProgress, externalEntranceOpacity, externalEntranceProgress, isActive, isPlaceholder]);

  // The flip itself is owned by SwipeCardDeck: its tap gesture animates
  // flipProgress on the UI thread. This card only renders that progress, so a
  // flip never re-renders React.
  //
  // Each face is a complete physical card surface. This avoids a transformed
  // parent/shell around transformed children, which could mirror the back face
  // text on Android. Front = 0 -> 180, back = 180 -> 360 keeps the back text
  // readable while the gradient/background itself flips with the card.
  // The opacity swap at 90° hides the far face without relying on
  // backfaceVisibility, which is unreliable on Android.
  const frontAnimatedStyle = useAnimatedStyle(() => ({
    opacity: flipProgress.value < 0.5 ? 1 : 0,
    transform: [
      { perspective: PERSPECTIVE },
      { rotateY: `${180 * flipProgress.value}deg` },
    ],
  }));

  // At rest (not flipped) the back face lies flat behind the front face,
  // fully covered but drawn. Hidden instead, it would be drawn for the first
  // time halfway through the card's first flip, and that frame came late:
  // the flip stuttered, more so with a long answer or an image.
  const backAnimatedStyle = useAnimatedStyle(() => {
    const progress = flipProgress.value;
    if (progress <= 0) {
      return {
        opacity: 1,
        transform: [
          { perspective: PERSPECTIVE },
          { rotateY: '0deg' },
        ],
      };
    }
    return {
      opacity: progress < 0.5 ? 0 : 1,
      transform: [
        { perspective: PERSPECTIVE },
        { rotateY: `${180 + (180 * progress)}deg` },
      ],
    };
  });

  const contentEntranceStyle = useAnimatedStyle(() => {
    const x = swipeX?.value ?? 0;
    const labelDistance = Math.max(80, cardWidth * 0.28);
    // Let the user see the card content for the first part of the gesture.
    // It then fades out, finishing before the direction label becomes visible,
    // so the label never sits on top of readable card text.
    const fadeStart = labelDistance * 0.55;
    const fadeEnd = labelDistance * 0.68;
    // The label starts at the same 40% point, so the card content is still
    // fully readable before the label phase begins and cannot disappear early.
    const swipeFade = interpolate(
      Math.abs(x),
      [fadeStart, fadeEnd],
      [1, 0],
      'clamp'
    );

    return {
      opacity: entranceOpacity.value * swipeFade,
      transform: [
        { translateY: (1 - entranceProgress.value) * ENTRANCE_OFFSET },
        {
          scale: ENTRANCE_SCALE + ((1 - ENTRANCE_SCALE) * entranceProgress.value),
        },
      ],
    };
  });

  // The back face skips the entrance spring: it is hidden while a new card
  // arrives, and a quick flip would otherwise show its text still scaling and
  // settling. It keeps only the swipe fade.
  const backContentStyle = useAnimatedStyle(() => {
    const x = swipeX?.value ?? 0;
    const labelDistance = Math.max(80, cardWidth * 0.28);
    return {
      opacity: interpolate(
        Math.abs(x),
        [labelDistance * 0.55, labelDistance * 0.68],
        [1, 0],
        'clamp'
      ),
    };
  });

  // Precompute all scaling outside UI-thread worklets. These helpers are regular
  // JavaScript functions and must never be called from useAnimatedStyle.
  const swipeLabelOffset = 7;

  // Direction-aware counter color accent. The deck supplies the active layer's
  // Reanimated translateX shared value, so all of this runs on the UI thread.
  const swipeAccentStyle = useAnimatedStyle(() => {
    const x = swipeX?.value ?? 0;
    const distance = Math.max(80, cardWidth * 0.28);
    const progress = Math.min(1, Math.abs(x) / distance);
    const start = 0.10;
    const accentProgress = progress <= start
      ? 0
      : (progress - start) / (1 - start);
    const accentColor = x < 0 ? leftSwipeAccentColor : rightSwipeAccentColor;
    // Flat on the card, so it fades out while the card is turning (a drag
    // right after a tap) and is whole again once a face lies flat.
    const flat = Math.abs(Math.cos(Math.PI * flipProgress.value));

    return {
      opacity: interpolate(accentProgress, [0, 1], [0, 0.18]) * flat,
      backgroundColor: accentColor,
    };
  });

  const swipeBorderStyle = useAnimatedStyle(() => {
    const x = swipeX?.value ?? 0;
    const distance = Math.max(80, cardWidth * 0.28);
    const progress = Math.min(1, Math.abs(x) / distance);
    const accentColor = x < 0 ? leftSwipeAccentColor : rightSwipeAccentColor;
    const flat = Math.abs(Math.cos(Math.PI * flipProgress.value));

    return {
      opacity: interpolate(progress, [0, 0.08, 1], [0, 0.55, 1]) * flat,
      borderColor: x === 0
        ? 'rgba(0, 0, 0, 0)'
        : interpolateColor(
          progress,
          [0, 1],
          ['rgba(0, 0, 0, 0)', accentColor]
        ),
    };
  });

  // Direction-aware labels. A single style is used so there is no JS-side
  // state change during the gesture.
  const leftSwipeLabelStyle = useAnimatedStyle(() => {
    const x = swipeX?.value ?? 0;
    const distance = Math.max(80, cardWidth * 0.28);
    const progress = Math.min(1, Math.abs(x) / distance);
    const visibleProgress = Math.min(1, Math.max(0, (progress - 0.68) / 0.32));
    return {
      opacity: x < 0 ? interpolate(visibleProgress, [0, 0.35, 1], [0, 0.35, 1]) : 0,
      transform: [
        { scale: interpolate(visibleProgress, [0, 1], [0.90, 1]) },
        { translateY: interpolate(visibleProgress, [0, 1], [swipeLabelOffset, 0]) },
      ],
    };
  });

  const rightSwipeLabelStyle = useAnimatedStyle(() => {
    const x = swipeX?.value ?? 0;
    const distance = Math.max(80, cardWidth * 0.28);
    const progress = Math.min(1, Math.abs(x) / distance);
    const visibleProgress = Math.min(1, Math.max(0, (progress - 0.68) / 0.32));
    return {
      opacity: x > 0 ? interpolate(visibleProgress, [0, 0.35, 1], [0, 0.35, 1]) : 0,
      transform: [
        { scale: interpolate(visibleProgress, [0, 1], [0.90, 1]) },
        { translateY: interpolate(visibleProgress, [0, 1], [swipeLabelOffset, 0]) },
      ],
    };
  });

  const containerStyle = useMemo(() => ({
    width: cardWidth,
    height: cardHeight,
    alignSelf: 'center',
  }), [cardHeight, cardWidth]);

  const baseCardStyle = useMemo(() => ({
    width: cardWidth,
    height: cardHeight,
    backgroundColor: cardBackground,
  }), [cardBackground, cardHeight, cardWidth]);

  const questionTextStyle = useMemo(() => [
    typography.styles.title2,
    {
      color: textColor,
      marginBottom: frontImage ? 16 : 0,
      textAlign: 'center',
    },
    frontCompact ? { fontSize: fontSizes.bodyLarge, lineHeight: lineHeightFor(frontText, 23) } : null,
  ], [frontCompact, frontImage, frontText, textColor]);

  const answerTextStyle = useMemo(() => [
    typography.styles.title2,
    {
      color: '#fff',
      textAlign: 'center',
      marginTop: 8,
      lineHeight: 28,
      fontFamily: fonts.semibold,
    },
  ], []);

  const subTextStyle = useMemo(() => [
    typography.styles.bodyLarge,
    {
      color: 'rgba(255, 255, 255, 0.9)',
      textAlign: 'center',
      marginTop: 8,
      lineHeight: 22,
      fontSize: fontSizes.body,
    },
  ], []);

  const noteTextStyle = useMemo(() => [
    typography.styles.bodyLarge,
    {
      color: 'rgba(255, 255, 255, 0.85)',
      textAlign: 'center',
      marginTop: 8,
      lineHeight: 22,
      fontSize: fontSizes.body,
      fontStyle: 'italic',
    },
  ], []);

  if (isPlaceholder) {
    return (
      <View style={containerStyle}>
        <View style={[styles.card, baseCardStyle, styles.placeholderCard]}>
          <LinearGradient
            colors={gradientColors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.gradient}
          />
        </View>
      </View>
    );
  }

  const swipeAccent = (
    <>
      <Reanimated.View
        pointerEvents="none"
        style={[styles.swipeAccentWash, swipeAccentStyle]}
      />
      <Reanimated.View
        pointerEvents="none"
        style={[styles.swipeAccentBorder, swipeBorderStyle]}
      />
    </>
  );

  return (
    <View style={containerStyle}>
      <Reanimated.View
        style={[styles.face, styles.frontFace, baseCardStyle, frontAnimatedStyle]}
        pointerEvents="none"
        renderToHardwareTextureAndroid
      >
        <LinearGradient
          colors={gradientColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.gradient}
        />
        {/* soft light in the top-left corner */}
        <LinearGradient
          colors={STUDY_CORNER_LIGHT}
          locations={[0, 0.6]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.8, y: 0.8 }}
          style={styles.gradient}
          pointerEvents="none"
        />

        <Reanimated.View pointerEvents="box-none" style={[styles.faceContent, contentEntranceStyle]}>
          <View style={styles.frontPressable}>
              <View
                style={[
                  styles.frontContent,
                  { justifyContent: frontImage || isFrontOverflowing ? 'flex-start' : 'center' },
                ]}
                onLayout={handleFrontViewportLayout}
              >
              <View
                style={styles.frontInner}
                onLayout={handleFrontContentLayout}
              >
                {frontImage ? (
                  <View
                    style={[
                      styles.imageContainer,
                      {
                        marginTop: 32,
                        height: (cardHeight * 1.85) / 5,
                      },
                    ]}
                  >
                    <Image
                      source={{ uri: frontImage }}
                      style={styles.cardImage}
                      fadeDuration={0}
                    />
                  </View>
                ) : null}

                <Text
                  style={questionTextStyle}
                >
                  {frontText}
                </Text>
              </View>
              </View>
          </View>
          {isFrontOverflowing ? (
            <LinearGradient
              pointerEvents="none"
              colors={backFadeColors}
              locations={[0, 0.6, 1]}
              style={styles.backFade}
            />
          ) : null}
        </Reanimated.View>
        {ACCENT_IN_FACES ? swipeAccent : null}
      </Reanimated.View>

      <Reanimated.View
        style={[styles.face, styles.backFace, baseCardStyle, backAnimatedStyle]}
        pointerEvents="none"
        renderToHardwareTextureAndroid
      >
        <LinearGradient
          colors={gradientColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.gradient}
        />
        {/* soft light in the top-left corner */}
        <LinearGradient
          colors={STUDY_CORNER_LIGHT}
          locations={[0, 0.6]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.8, y: 0.8 }}
          style={styles.gradient}
          pointerEvents="none"
        />

        <Reanimated.View pointerEvents="box-none" style={[styles.faceContent, backContentStyle]}>
          <View style={styles.backPadding}>
          <View
            style={[
              styles.backViewport,
              { justifyContent: isBackOverflowing ? 'flex-start' : 'center' },
            ]}
            onLayout={handleBackViewportLayout}
          >
            <View
              style={styles.backContent}
              onLayout={handleBackContentLayout}
            >
              <View style={styles.answerSection}>
                <Pill
                  label={t('swipeDeck.answer', 'Answer')}
                  icon={
                    <PhosphorIcon
                      icon={ICONS.answer}
                      size={14}
                      color="#fff"
                    />
                  }
                />
                {backImage ? (
                  <View style={[styles.backImageContainer, { height: cardHeight * 0.3 }]}>
                    <Image
                      source={{ uri: backImage }}
                      style={styles.cardImage}
                      fadeDuration={0}
                    />
                  </View>
                ) : null}
                <Text maxFontSizeMultiplier={1} 
                  style={[answerTextStyle, { lineHeight: lineHeightFor(backPrimaryText, 28) }]}
                >
                  {backPrimaryText}
                </Text>
              </View>

              {card?.cards?.example ? (
                <>
                  <SectionDivider />
                  <View style={styles.answerSection}>
                    <Pill
                      label={t('swipeDeck.example', 'Example')}
                      icon={<PhosphorIcon icon={ICONS.hint} size={14} color="#fff" />}
                    />
                    <Text maxFontSizeMultiplier={1}
                      style={[subTextStyle, { lineHeight: lineHeightFor(card.cards.example, 22) }]}
                    >
                      {card.cards.example}
                    </Text>
                  </View>
                </>
              ) : null}

              {card?.cards?.note ? (
                <>
                  <SectionDivider />
                  <View style={styles.answerSection}>
                    <Pill
                      label={t('swipeDeck.note', 'Note')}
                      icon={
                        <PhosphorIcon
                          icon={ICONS.note}
                          size={14}
                          color="#fff"
                        />
                      }
                    />
                    <Text maxFontSizeMultiplier={1}
                      style={[noteTextStyle, { lineHeight: lineHeightFor(card.cards.note, 22) }]}
                    >
                      {card.cards.note}
                    </Text>
                  </View>
                </>
              ) : null}
            </View>
          </View>
          </View>
          {isBackOverflowing ? (
            <LinearGradient
              pointerEvents="none"
              colors={backFadeColors}
              locations={[0, 0.6, 1]}
              style={styles.backFade}
            />
          ) : null}
        </Reanimated.View>
        {ACCENT_IN_FACES ? swipeAccent : null}
      </Reanimated.View>

      {ACCENT_IN_FACES ? null : swipeAccent}

      <Reanimated.View
        pointerEvents="none"
        style={styles.swipeLabelLayer}
      >
        <Reanimated.Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} style={[styles.swipeLabel, styles.swipeLabelOffWhite, leftSwipeLabelStyle]}>
          {t('swipeDeck.tutorial.swipeHintLeft', 'Tekrarla')}
        </Reanimated.Text>
        <Reanimated.Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} style={[styles.swipeLabel, styles.swipeLabelOffWhite, rightSwipeLabelStyle]}>
          {t('swipeDeck.tutorial.swipeHintRight', 'Öğrendim')}
        </Reanimated.Text>
      </Reanimated.View>
    </View>
  );
}

// The back face's section heading and divider.
const Pill = memo(function Pill({ label, icon }) {
  return (
    <View style={styles.pill}>
      {icon ? <View style={styles.pillIcon}>{icon}</View> : null}
      <Text style={styles.pillText}>{label}</Text>
    </View>
  );
});

const SectionDivider = memo(function SectionDivider() {
  return <View style={styles.sectionDivider} />;
});

function areEqual(prev, next) {
  if (prev.isPlaceholder !== next.isPlaceholder) return false;
  // With the deck's own entrance values, isActive changes nothing on screen:
  // the card is not drawn again when it becomes the top card.
  if (prev.isActive !== next.isActive && !(next.entranceProgress && next.entranceOpacity)) return false;
  if (prev.cardId !== next.cardId) return false;
  if (prev.cardWidth !== next.cardWidth || prev.cardHeight !== next.cardHeight) return false;
  if (prev.cardBackground !== next.cardBackground) return false;
  if (prev.textColor !== next.textColor) return false;
  if (prev.overflowFlags !== next.overflowFlags) return false;
  if (prev.reversed !== next.reversed) return false;
  if (prev.swipeX !== next.swipeX) return false;
  if (prev.leftSwipeAccentColor !== next.leftSwipeAccentColor) return false;
  if (prev.rightSwipeAccentColor !== next.rightSwipeAccentColor) return false;
  if (prev.flipProgress !== next.flipProgress) return false;
  if (prev.entranceProgress !== next.entranceProgress) return false;
  if (prev.entranceOpacity !== next.entranceOpacity) return false;

  const prevGrad = Array.isArray(prev.gradientColors)
    ? prev.gradientColors.join('|')
    : String(prev.gradientColors);
  const nextGrad = Array.isArray(next.gradientColors)
    ? next.gradientColors.join('|')
    : String(next.gradientColors);
  if (prevGrad !== nextGrad) return false;

  const pc = prev.card?.cards;
  const nc = next.card?.cards;
  if (!pc && !nc) return true;
  if (!pc || !nc) return false;

  return (
    pc.question === nc.question &&
    pc.answer === nc.answer &&
    pc.example === nc.example &&
    pc.note === nc.note &&
    pc.image === nc.image
  );
}


// Speaker / favourite / "see more" controls drawn on top of the active card.
// They sit outside the card's gesture surface (so a press never flips the
// card) but follow its entrance, swipe fade and flip timeline.
const AnimatedActionPressable = Reanimated.createAnimatedComponent(Pressable);
const ACTION_ENTRANCE_OFFSET = 8;
// Where "see more" waits while it does not apply (far off the card), so it
// cannot take a touch there.
const SHOW_MORE_PARKED_X = 4000;

const NO_STORE_SUBSCRIBE = () => () => {};

export const SwipeCardActions = memo(function SwipeCardActions({
  cardId,
  cardWidth,
  isFavorite: isFavoriteProp = false,
  // Optional: the favourites as a store, so a change draws only this row.
  favoriteStore = null,
  favoriteColor,
  onFavoritePress,
  swipeX,
  flipProgress,
  entranceProgress,
  entranceOpacity,
  // In the deck: the index of the card this row belongs to and of the card
  // on top right now (both UI-thread values). "See more" is for the top card.
  shownIndex = null,
  uiActiveIndex = null,
  // "See more" per face: the front (question) and the back (answer), or
  // `overflow` (shared value, 1: front, 2: back) set by the card itself.
  overflow = null,
  showMoreFront = false,
  showMore = false,
  showMoreLabel,
  onShowMorePress,
  showMoreTextColor = '#1C1C1C',
  onSpeakPress,
  isSpeaking: isSpeakingProp = false,
  // Optional: the card being read aloud as a store (see favoriteStore).
  speakingStore = null,
  speakLabel,
  stopSpeakingLabel,
}) {
  const isFavoriteInStore = useSyncExternalStore(
    favoriteStore ? favoriteStore.subscribe : NO_STORE_SUBSCRIBE,
    () => (favoriteStore ? favoriteStore.has(cardId) : false)
  );
  const isFavorite = favoriteStore ? isFavoriteInStore : isFavoriteProp;
  const isSpeakingInStore = useSyncExternalStore(
    speakingStore ? speakingStore.subscribe : NO_STORE_SUBSCRIBE,
    () => (speakingStore ? speakingStore.has(cardId) : false)
  );
  const isSpeaking = speakingStore ? isSpeakingInStore : isSpeakingProp;

  // This timeline intentionally mirrors SwipeFlipCard.contentEntranceStyle.
  // The action row is outside the ScrollView/face content, but it uses the
  // exact same shared entrance/fade values as the card content.
  const actionEntranceStyle = useAnimatedStyle(() => {
    const x = swipeX?.value ?? 0;
    const labelDistance = Math.max(80, cardWidth * 0.28);
    const fadeStart = labelDistance * 0.55;
    const fadeEnd = labelDistance * 0.68;
    const swipeFade = interpolate(
      Math.abs(x),
      [fadeStart, fadeEnd],
      [1, 0],
      'clamp'
    );

    const entrance = entranceProgress?.value ?? 1;
    const opacity = entranceOpacity?.value ?? 1;

    return {
      opacity: opacity * swipeFade,
      transform: [
        { translateY: (1 - entrance) * ACTION_ENTRANCE_OFFSET },
        { scale: 0.96 + (0.04 * entrance) },
      ],
    };
  });

  // The action row itself never participates in the card content ScrollView.
  // Only the visual heart faces use the same Y-axis flip timeline as the card.
  const frontFlipStyle = useAnimatedStyle(() => ({
    transform: [
      { perspective: 1200 },
      { rotateY: `${180 * (flipProgress?.value ?? 0)}deg` },
    ],
  }));

  const backFlipStyle = useAnimatedStyle(() => ({
    transform: [
      { perspective: 1200 },
      { rotateY: `${180 + (180 * (flipProgress?.value ?? 0))}deg` },
    ],
  }));

  // "See more" belongs to one face of the card on top: it fades with that
  // face's half of the flip, and anywhere else it is parked out of reach.
  // All of it follows UI-thread values, so neither a flip nor a card taking
  // over renders anything.
  const hasShowMore = Boolean(overflow) || showMore || showMoreFront;
  const showMoreStyle = useAnimatedStyle(() => {
    const x = swipeX?.value ?? 0;
    const labelDistance = Math.max(80, cardWidth * 0.28);
    const swipeFade = interpolate(
      Math.abs(x),
      [labelDistance * 0.55, labelDistance * 0.68],
      [1, 0],
      'clamp'
    );
    const flip = flipProgress?.value ?? 0;
    const flags = overflow ? overflow.value : 0;
    const front = overflow ? (flags & 1) !== 0 : showMoreFront;
    const back = overflow ? (flags & 2) !== 0 : showMore;
    const onTop = !shownIndex || !uiActiveIndex || shownIndex.value === uiActiveIndex.value;
    const applies = onTop && (flip < 0.5 ? front : back);
    // each face's button fades with its own half of the flip
    const frontVisible = front ? interpolate(flip, [0, 0.5], [1, 0], 'clamp') : 0;
    const backVisible = back ? interpolate(flip, [0.5, 1], [0, 1], 'clamp') : 0;
    return {
      opacity: applies
        ? Math.max(frontVisible, backVisible) * swipeFade * (entranceOpacity?.value ?? 1)
        : 0,
      transform: [{ translateX: applies ? 0 : SHOW_MORE_PARKED_X }],
    };
  });

  const handleShowMorePress = useCallback(() => {
    triggerHaptic('light');
    onShowMorePress?.(cardId);
  }, [cardId, onShowMorePress]);

  const handlePress = useCallback(() => {
    triggerHaptic('medium');
    onFavoritePress?.(cardId);
  }, [cardId, onFavoritePress]);

  const handleSpeakPress = useCallback(() => {
    triggerHaptic('light');
    onSpeakPress?.(cardId);
  }, [cardId, onSpeakPress]);

  // Speaker (top-left): same two-face flip as the heart, so it turns with the
  // card. It looks the same while speaking; tapping again stops.
  const speakIcon = ICONS.speak;
  const speakIconColor = '#FFF7ED';

  const favoriteIcon = isFavorite ? ICONS.favorite : ICONS.favoriteOff;
  const favoriteIconColor = isFavorite ? favoriteColor : '#FFF7ED';

  return (
    <>
    <View
      pointerEvents="box-none"
      style={styles.cardActionRow}
    >
      {onSpeakPress ? (
        <AnimatedActionPressable
          accessibilityRole="button"
          accessibilityLabel={isSpeaking ? stopSpeakingLabel : speakLabel}
          onPress={handleSpeakPress}
          hitSlop={{
            top: 10,
            bottom: 10,
            left: 10,
            right: 10,
          }}
          style={[styles.cardActionButton, actionEntranceStyle]}
        >
          <Reanimated.View
            pointerEvents="none"
            style={styles.cardActionIconStage}
          >
            <Reanimated.View
              style={[styles.cardActionIconFace, styles.cardActionIconFrontFace, frontFlipStyle]}
            >
              <PhosphorIcon icon={speakIcon} size={25} color={speakIconColor} />
            </Reanimated.View>
            <Reanimated.View
              style={[styles.cardActionIconFace, styles.cardActionIconBackFace, backFlipStyle]}
            >
              <PhosphorIcon icon={speakIcon} size={25} color={speakIconColor} />
            </Reanimated.View>
          </Reanimated.View>
        </AnimatedActionPressable>
      ) : <View />}

      <AnimatedActionPressable
        accessibilityRole="button"
        accessibilityLabel={isFavorite ? 'Favorilerden kaldır' : 'Favorilere ekle'}
        onPress={handlePress}
        hitSlop={{
          top: 10,
          bottom: 10,
          left: 10,
          right: 10,
        }}
        style={[styles.cardActionButton, actionEntranceStyle]}
      >
        <Reanimated.View
          pointerEvents="none"
          style={styles.cardActionIconStage}
        >
          <Reanimated.View
            style={[styles.cardActionIconFace, styles.cardActionIconFrontFace, frontFlipStyle]}
          >
            <PhosphorIcon
              icon={favoriteIcon}
              size={25}
              color={favoriteIconColor}
            />
          </Reanimated.View>

          <Reanimated.View
            style={[styles.cardActionIconFace, styles.cardActionIconBackFace, backFlipStyle]}
          >
            <PhosphorIcon
              icon={favoriteIcon}
              size={25}
              color={favoriteIconColor}
            />
          </Reanimated.View>
        </Reanimated.View>
      </AnimatedActionPressable>
    </View>

      {hasShowMore ? (
        <View
          pointerEvents="box-none"
          style={styles.showMoreRow}
        >
          <AnimatedActionPressable
            accessibilityRole="button"
            accessibilityLabel={showMoreLabel}
            onPress={handleShowMorePress}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={[styles.showMoreButton, showMoreStyle]}
          >
            <Text style={[styles.showMoreText, { color: showMoreTextColor }]}>{showMoreLabel}</Text>
            <PhosphorIcon icon={ICONS.dropdown} size={14} color={showMoreTextColor} />
          </AnimatedActionPressable>
        </View>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  showMoreRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 16,
    zIndex: 300,
    elevation: 300,
    alignItems: 'center',
  },
  showMoreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
  },
  showMoreText: {
    ...typography.styles.headline,
    fontSize: fontSizes.subhead,
  },
  cardActionRow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 64,
    zIndex: 300,
    elevation: 300,
    flexDirection: 'row',
    alignItems: 'center',
    // Speaker on the left, favourite on the right.
    justifyContent: 'space-between',
    paddingHorizontal: 12,
  },
  cardActionButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  cardActionIconStage: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cardActionIconFace: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backfaceVisibility: 'hidden',
  },
  cardActionIconFrontFace: {
    zIndex: 2,
  },
  cardActionIconBackFace: {
    zIndex: 1,
  },
  card: {
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  swipeAccentWash: {
    ...StyleSheet.absoluteFill,
    borderRadius: 26,
    zIndex: 10,
  },
  swipeAccentBorder: {
    ...StyleSheet.absoluteFill,
    borderRadius: 26,
    borderWidth: 2,
    zIndex: 11,
  },
  swipeLabelLayer: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 50,
  },
  swipeLabel: {
    position: 'absolute',
    fontSize: fontSizes.title2,
    fontFamily: fonts.bold,
    letterSpacing: 0.4,
    textShadowColor: 'rgba(0,0,0,0.16)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  swipeLabelOffWhite: {
    color: '#FFF7ED',
  },
  placeholderCard: {
    position: 'relative',
  },
  gradient: {
    ...StyleSheet.absoluteFill,
    borderRadius: 24,
  },
  face: {
    position: 'absolute',
    left: 0,
    top: 0,
    borderRadius: 26,
    overflow: 'hidden',
    backfaceVisibility: 'hidden',
  },
  frontFace: {
    zIndex: 2,
  },
  backFace: {
    zIndex: 1,
  },
  faceContent: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100%',
    height: '100%',
  },
  backPadding: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 24,
  },
  backViewport: {
    flex: 1,
    width: '100%',
    overflow: 'hidden',
  },
  backImageContainer: {
    width: '100%',
    marginBottom: 8,
  },
  backFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 110,
  },
  frontPressable: {
    flex: 1,
    width: '100%',
    padding: 24,
  },
  frontContent: {
    flex: 1,
    alignItems: 'center',
    width: '100%',
    overflow: 'hidden',
  },
  frontInner: {
    alignItems: 'center',
    width: '100%',
  },
  backContent: {
    width: '100%',
  },
  imageContainer: {
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 22,
  },
  cardImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'contain',
    borderRadius: 24,
  },
  answerSection: {
    alignItems: 'center',
    marginBottom: 24,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    marginBottom: 8,
  },
  pillIcon: {
    marginRight: 6,
  },
  pillText: {
    color: '#fff',
    fontFamily: fonts.bold,
    fontSize: fontSizes.caption,
    letterSpacing: 0.5,
  },
  sectionDivider: {
    width: '60%',
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    marginVertical: 20,
    alignSelf: 'center',
  },
});

export default memo(SwipeFlipCard, areEqual);