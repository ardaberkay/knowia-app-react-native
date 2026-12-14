import { useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Animated, ActivityIndicator, useWindowDimensions } from 'react-native';
import { useTheme } from '../../theme/theme';
import { LinearGradient } from 'expo-linear-gradient';
import { useDeckCardSize } from '../ui/DeckUi';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { typography } from '../../theme/typography';

// Loading state for the list screens: the native spinner, shown only once
// loading has taken longer than `delay` ms. A fast load shows nothing, so the
// screen never flashes a loader for a split second.
export const DelayedSpinner = ({ delay = 300, style }) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);

  return (
    <View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center' }, style]}>
      {visible ? <ActivityIndicator /> : null}
    </View>
  );
};

// Empty state of the lists (same look everywhere, as on the chapter cards
// page): a faded 56 icon and a short line under it, centred in `style`.
// Callers keep their own container size, so nothing around it moves.
export const ListEmptyState = ({ icon, text, style }) => {
  const { colors } = useTheme();
  return (
    <View style={[styles.emptyState, style]} pointerEvents="none">
      <PhosphorIcon icon={icon} size={56} color={colors.muted} style={styles.emptyIcon} />
      <Text style={[typography.styles.body, styles.emptyText, { color: colors.subtext }]}>{text}</Text>
    </View>
  );
};

// Shared shimmer for the skeleton screens (DeckSkeleton, DiscoverDecksSkeleton,
// MyDecksSkeleton): a gradient band sweeping across the box every `duration` ms.
export const ShimmerOverlay = ({ style, delay = 0, duration = 4000, isDarkMode = false, borderRadius = 0, screenWidth }) => {
  const shimmerAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmerAnim, {
          toValue: 1,
          duration,
          delay,
          useNativeDriver: true,
        }),
        Animated.timing(shimmerAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [delay, duration, shimmerAnim]);

  const translateX = useMemo(() => shimmerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-screenWidth, screenWidth],
  }), [screenWidth, shimmerAnim]);

  const shimmerColors = isDarkMode
    ? ['transparent', 'rgba(255, 255, 255, 0.15)', 'transparent']
    : ['transparent', 'rgba(255, 255, 255, 0.4)', 'transparent'];

  return (
    <Animated.View
      style={[
        style,
        {
          transform: [{ translateX }],
          borderRadius: borderRadius,
          overflow: 'hidden',
        },
      ]}
      pointerEvents="none"
    >
      <LinearGradient
        colors={shimmerColors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ flex: 1, width: screenWidth, borderRadius: borderRadius }}
      />
    </Animated.View>
  );
};

export const ShimmerBox = ({ children, style, delay = 0, duration, isDarkMode = false, borderRadius = 0, screenWidth }) => {
  return (
    <View style={[{ overflow: 'hidden', borderRadius: borderRadius }, style]}>
      {children}
      <ShimmerOverlay
        style={StyleSheet.absoluteFill}
        delay={delay}
        duration={duration}
        isDarkMode={isDarkMode}
        borderRadius={borderRadius}
        screenWidth={screenWidth}
      />
    </View>
  );
};

// Skeleton surfaces: the card, its placeholders, and the bottom strip (a step
// lighter, like the cards' frosted strip).
const skeletonColors = (isDarkMode) => ({
  card: isDarkMode ? '#222' : '#ececec',
  line: isDarkMode ? '#333' : '#ddd',
  strip: isDarkMode ? '#2A2A2A' : '#e2e2e2',
  stripEdge: isDarkMode ? '#333' : '#d4d4d4',
});

// Home's horizontal rows (DeckUi DeckCard, 140 x 196): creator row, titles
// and the bottom strip. progressMode (Çalıştığım Desteler): the strip's top
// edge is the progress track and the left holds the percent.
export default function DeckSkeleton({ progressMode = false }) {
  const { isDarkMode } = useTheme();
  const { width: SCREEN_WIDTH } = useWindowDimensions();
  const { width: DECK_SKELETON_WIDTH, height: DECK_SKELETON_HEIGHT } = useDeckCardSize();
  const c = skeletonColors(isDarkMode);

  return (
    <View style={[styles.skeletonCard, { width: DECK_SKELETON_WIDTH, height: DECK_SKELETON_HEIGHT, backgroundColor: c.card }]}>
      <View style={styles.skeletonCardBody}>
        <View style={styles.profileRow}>
          <ShimmerBox delay={0} isDarkMode={isDarkMode} borderRadius={13} screenWidth={SCREEN_WIDTH}>
            <View style={[styles.avatar, { backgroundColor: c.line }]} />
          </ShimmerBox>
          <ShimmerBox delay={20} isDarkMode={isDarkMode} borderRadius={6} screenWidth={SCREEN_WIDTH}>
            <View style={[styles.usernameLine, { backgroundColor: c.line }]} />
          </ShimmerBox>
        </View>

        <View style={[styles.centerRow, styles.centerRowWithStrip]}>
          <ShimmerBox delay={40} isDarkMode={isDarkMode} borderRadius={8} screenWidth={SCREEN_WIDTH}>
            <View style={[styles.titleLine, { backgroundColor: c.line }]} />
          </ShimmerBox>
          <View style={[styles.divider, { backgroundColor: c.line }]} />
          <ShimmerBox delay={60} isDarkMode={isDarkMode} borderRadius={7} screenWidth={SCREEN_WIDTH}>
            <View style={[styles.subtitleLine, { backgroundColor: c.line }]} />
          </ShimmerBox>
        </View>
      </View>

      <SkeletonStrip
        height={38}
        progress={progressMode}
        heartSize={28}
        colors={c}
        isDarkMode={isDarkMode}
        screenWidth={SCREEN_WIDTH}
        delay={80}
      />
    </View>
  );
}

// The cards' bottom strip: counts (or percent) on the left, the heart on the
// right; with progress, a track along the top edge.
const SkeletonStrip = ({ height, progress, heartSize, colors: c, isDarkMode, screenWidth, delay = 0, paddingLeft = 11, paddingRight = 5 }) => (
  <View style={[styles.strip, { height, paddingLeft, paddingRight, backgroundColor: c.strip, borderTopColor: c.stripEdge }]}>
    {progress ? <View style={[styles.stripTrack, { backgroundColor: isDarkMode ? '#3A3A3A' : '#d0d0d0' }]} /> : null}
    <ShimmerBox delay={delay} isDarkMode={isDarkMode} borderRadius={6} screenWidth={screenWidth}>
      <View style={[progress ? styles.stripPercentLine : styles.stripCountLine, { backgroundColor: c.line }]} />
    </ShimmerBox>
    <View style={{ flex: 1 }} />
    <ShimmerBox delay={delay + 20} isDarkMode={isDarkMode} borderRadius={heartSize / 2} screenWidth={screenWidth}>
      <View style={{ width: heartSize, height: heartSize, borderRadius: heartSize / 2, backgroundColor: c.line }} />
    </ShimmerBox>
  </View>
);

// List pages' grid card (DeckList DeckCard): variant 'favorite' (creator
// row; ranking ribbon with `ranked`, as on Discover), 'inProgress' (creator
// row, progress in the strip) or 'myDecks' (counts row at the top centre,
// progress in the strip).
export const GridDeckSkeletonCard = ({ variant = 'favorite', ranked = false, height, delay = 0, style }) => {
  const { isDarkMode } = useTheme();
  const { width: SCREEN_WIDTH } = useWindowDimensions();
  const c = skeletonColors(isDarkMode);
  const isMyDecks = variant === 'myDecks';
  const showProgress = isMyDecks || variant === 'inProgress';

  return (
    <View style={[styles.gridCard, { height, backgroundColor: c.card }, style]}>
      {isMyDecks ? (
        <View style={styles.gridCountsRow}>
          <ShimmerBox delay={delay} isDarkMode={isDarkMode} borderRadius={7} screenWidth={SCREEN_WIDTH}>
            <View style={[styles.gridCountsLine, { backgroundColor: c.line }]} />
          </ShimmerBox>
        </View>
      ) : (
        <View style={styles.gridProfileRow}>
          <ShimmerBox delay={delay} isDarkMode={isDarkMode} borderRadius={16} screenWidth={SCREEN_WIDTH}>
            <View style={[styles.gridAvatar, { backgroundColor: c.line }]} />
          </ShimmerBox>
          <ShimmerBox delay={delay + 20} isDarkMode={isDarkMode} borderRadius={7} screenWidth={SCREEN_WIDTH}>
            <View style={[styles.gridUsernameLine, { backgroundColor: c.line }]} />
          </ShimmerBox>
        </View>
      )}

      {ranked ? (
        <View style={[styles.gridRibbon, { backgroundColor: c.line }]} />
      ) : null}

      <View style={styles.gridTitleArea}>
        <ShimmerBox delay={delay + 40} isDarkMode={isDarkMode} borderRadius={8} screenWidth={SCREEN_WIDTH}>
          <View style={[styles.gridTitleLine, { backgroundColor: c.line }]} />
        </ShimmerBox>
        <View style={[styles.divider, styles.gridDivider, { backgroundColor: c.line }]} />
        <ShimmerBox delay={delay + 60} isDarkMode={isDarkMode} borderRadius={8} screenWidth={SCREEN_WIDTH}>
          <View style={[styles.gridSubtitleLine, { backgroundColor: c.line }]} />
        </ShimmerBox>
      </View>

      <SkeletonStrip
        height={44}
        progress={showProgress}
        heartSize={32}
        colors={c}
        isDarkMode={isDarkMode}
        screenWidth={SCREEN_WIDTH}
        delay={delay + 80}
        paddingLeft={14}
        paddingRight={7}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  emptyIcon: {
    opacity: 0.5,
    marginBottom: 12,
  },
  emptyText: {
    textAlign: 'center',
    opacity: 0.7,
  },
  skeletonCard: {
    borderRadius: 18,
    marginRight: 10,
    marginBottom: 8,
    overflow: 'hidden',
  },
  skeletonCardBody: {
    flex: 1,
    padding: 8, // DeckUi deckCardGradient (no bottom padding: the strip)
    paddingBottom: 0,
  },
  centerRow: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // titles centred between the creator row and the strip, as on the cards
  centerRowWithStrip: {
    paddingTop: 32,
    paddingBottom: 4,
  },
  profileRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    marginRight: 5,
  },
  usernameLine: {
    width: 64,
    height: 12,
    borderRadius: 6,
  },
  titleLine: {
    width: 80,
    height: 16,
    borderRadius: 8,
  },
  divider: {
    width: 50,
    height: 2,
    borderRadius: 1,
    marginVertical: 10,
    opacity: 0.5,
  },
  subtitleLine: {
    width: 65,
    height: 14,
    borderRadius: 7,
  },

  // bottom strip
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
  },
  stripTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: -1,
    height: 3,
  },
  stripCountLine: {
    width: 36,
    height: 12,
    borderRadius: 6,
  },
  stripPercentLine: {
    width: 34,
    height: 14,
    borderRadius: 7,
  },

  // list grid card
  gridCard: {
    flex: 1,
    borderRadius: 18,
    overflow: 'hidden',
  },
  gridProfileRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  gridAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    marginRight: 6,
  },
  gridUsernameLine: {
    width: 64,
    height: 13,
    borderRadius: 7,
  },
  gridCountsRow: {
    position: 'absolute',
    top: 15,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  gridCountsLine: {
    width: 96,
    height: 16,
    borderRadius: 8,
  },
  // Discover's ranking ribbon (32 x 46 on the card)
  gridRibbon: {
    position: 'absolute',
    top: 0,
    right: 12,
    width: 32,
    height: 42,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  // centred where DeckList's titleAreaWithStrip centres the titles (the
  // strip here is in the flow, there it overlays the card's 16 padding)
  gridTitleArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingTop: 40,
  },
  gridTitleLine: {
    width: 96,
    height: 16,
    borderRadius: 8,
  },
  gridDivider: {
    width: 60,
    marginVertical: 8,
  },
  gridSubtitleLine: {
    width: 80,
    height: 14,
    borderRadius: 7,
  },
});
