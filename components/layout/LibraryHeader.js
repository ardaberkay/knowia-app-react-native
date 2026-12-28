import { memo, useMemo, useRef } from 'react';
import { Animated, Image, StyleSheet, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import SegmentedControl from '../ui/SegmentedControl';
import { ICONS } from '../../theme/icons';
import { useTheme } from '../../theme/theme';
import { typography } from '../../theme/typography';
import { SCREEN_TITLE_HEIGHT, spacing } from '../../theme/layout';

/**
 * One count row: icon in the tab's colour, the number stressed, its unit quiet.
 * The number sits wherever the language puts it ("4 deste", "デッキ4個").
 */
function CountRow({ icon, iconColor, count, text }) {
  const { colors } = useTheme();
  const number = String(count);
  const at = text.indexOf(number);
  return (
    <View style={styles.countRow}>
      <PhosphorIcon icon={icon} size={18} color={iconColor} />
      <Text style={[typography.styles.body, styles.countText, { color: colors.muted }]} numberOfLines={1}>
        {at < 0 ? text : (
          <>
            {text.slice(0, at)}
            <Text style={[styles.countNumber, { color: colors.text }]}>{number}</Text>
            {text.slice(at + number.length)}
          </>
        )}
      </Text>
    </View>
  );
}

/**
 * Library header: part of the page (no card surface), lit by a soft top glow
 * that takes the selected tab's colour (orange / pink, same strength as
 * Discover). Holds the page title ("Kitaplığım", same place and style as
 * Discover's), per tab the deck and card counts (two rows under the title) and
 * an illustration beside them, and the tabs under it.
 *
 * `progress` = PagerView position + offset (native Animated value). The intro
 * cross-fades between tabs on that value, so swiping the pager animates the
 * header without any React re-render.
 *
 * It floats over the pages (absolute) and collapses like Discover's header:
 * `collapsed` (native Animated value, 0 .. collapseDistance) is how far the
 * lists have scrolled the header away. The title and intro slide up and fade
 * out, the glow fades, and a solid background fades in behind the tabs, which
 * stay pinned under the status bar. `onHeightChange(height)` reports the
 * header's full height (the lists' top padding).
 */
function LibraryHeader({ progress, onTabPress, summary, collapsed, collapseDistance, onHeightChange }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const notCollapsed = useRef(new Animated.Value(0)).current;
  if (!collapsed) collapsed = notCollapsed; // eslint-disable-line no-param-reassign
  const distance = Math.max(1, collapseDistance || 1);
  // Made once per value / distance: new interpolations on every render would
  // rebuild the native animation nodes each time the header re-renders.
  const { translateY, contentOpacity, glowOpacity, solidOpacity } = useMemo(() => ({
    translateY: collapsed.interpolate({ inputRange: [0, distance], outputRange: [0, -distance], extrapolate: 'clamp' }),
    contentOpacity: collapsed.interpolate({ inputRange: [0, distance * 0.7], outputRange: [1, 0], extrapolate: 'clamp' }),
    glowOpacity: collapsed.interpolate({ inputRange: [0, distance], outputRange: [1, 0], extrapolate: 'clamp' }),
    solidOpacity: collapsed.interpolate({ inputRange: [0, distance], outputRange: [0, 1], extrapolate: 'clamp' }),
  }), [collapsed, distance]);
  // Per tab (index): its glow and its intro, cross-faded on the pager position.
  const tabAnim = useMemo(() => [0, 1].map((index) => ({
    glowOpacity: progress.interpolate({
      inputRange: [index - 1, index, index + 1],
      outputRange: [0, 1, 0],
      extrapolate: 'clamp',
    }),
    introOpacity: progress.interpolate({
      inputRange: [index - 1, index - 0.5, index, index + 0.5, index + 1],
      outputRange: [0, 0, 1, 0, 0],
      extrapolate: 'clamp',
    }),
    introTranslateY: progress.interpolate({
      inputRange: [index - 1, index, index + 1],
      outputRange: [6, 0, 6],
      extrapolate: 'clamp',
    }),
  })), [progress]);

  const tabs = [
    {
      key: 'myDecks',
      label: t('library.myDecks', 'Destelerim'),
      counts: summary ? { decks: summary.myDecks, cards: summary.myCards } : null,
      glow: colors.buttonColor,
      image: require('../../assets/images/mydecks_hedgehog.webp'),
    },
    {
      key: 'favorites',
      label: t('library.favorites', 'Favorilerim'),
      counts: summary ? { decks: summary.favoriteDecks, cards: summary.favoriteCards } : null,
      glow: '#F5576C',
      image: require('../../assets/images/favorites_hedgehog.webp'),
    },
  ];

  return (
    <Animated.View
      pointerEvents="box-none"
      onLayout={(e) => onHeightChange?.(e.nativeEvent.layout.height)}
      style={[styles.surface, { paddingTop: insets.top, transform: [{ translateY }] }]}
    >
      {/* Solid background, visible once a list scrolls under the tabs. */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, opacity: solidOpacity }]}
      />
      {/* Soft light from the top centre, fading out by the tabs; one layer per
          tab, cross-faded on the pager position (native driver). */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: glowOpacity }]}>
      {tabs.map((tab, index) => (
        <Animated.View
          key={`glow_${tab.key}`}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { opacity: tabAnim[index].glowOpacity }]}
        >
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id={`libraryGlow_${tab.key}`} cx="50%" cy="0%" rx="70%" ry="100%" fx="50%" fy="0%">
                <Stop offset="0" stopColor={tab.glow} stopOpacity={GLOW_STRENGTH} />
                <Stop offset="0.5" stopColor={tab.glow} stopOpacity={GLOW_STRENGTH * 0.4} />
                <Stop offset="1" stopColor={tab.glow} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#libraryGlow_${tab.key})`} />
          </Svg>
        </Animated.View>
      ))}
      </Animated.View>
      <Animated.View pointerEvents="none" style={{ opacity: contentOpacity }}>
      <View style={styles.titleRow}>
        <Text style={[typography.styles.screenTitle, { color: colors.text }]} numberOfLines={1}>
          {t('tabs.library', 'Kitaplığım')}
        </Text>
      </View>
      <View style={styles.introArea} />
      {tabs.map((tab, index) => {
        const { introOpacity, introTranslateY } = tabAnim[index];
        return (
          <Animated.View
            key={tab.key}
            pointerEvents="none"
            style={[styles.intro, { opacity: introOpacity, transform: [{ translateY: introTranslateY }] }]}
          >
            <View style={styles.counts}>
              {tab.counts ? (
                <>
                  <CountRow
                    icon={ICONS.deck}
                    iconColor={tab.glow}
                    count={tab.counts.decks}
                    text={t('library.deckCount', { count: tab.counts.decks, defaultValue: `${tab.counts.decks} deste` })}
                  />
                  <CountRow
                    icon={ICONS.stack}
                    iconColor={tab.glow}
                    count={tab.counts.cards}
                    text={t('profile.activity.goalCount', { count: tab.counts.cards, defaultValue: `${tab.counts.cards} kart` })}
                  />
                </>
              ) : null}
            </View>
            <Image source={tab.image} style={styles.introImage} fadeDuration={0} />
          </Animated.View>
        );
      })}
      </Animated.View>

      {/* Underline tabs sit on the hero's bottom edge as its "hinge" to the
          content: bare labels + a sliding orange bar, no extra container.
          They stay pinned when the rest scrolls away. */}
      <SegmentedControl
        variant="underline"
        segments={tabs}
        progress={progress}
        onChange={onTabPress}
        thumbColor={colors.buttonColor}
        inactiveTextColor={colors.muted}
        activeTextColor={colors.text}
        height={TABS_HEIGHT}
        style={styles.segmented}
      />
    </Animated.View>
  );
}

const IMAGE_SIZE = 126;
// Space under the title, for the two count rows. The illustration is a little
// taller than the title and this space together and reaches up into the empty
// strip above the title.
const INTRO_HEIGHT = 72;
const TABS_HEIGHT = 44;
const TABS_MARGIN_TOP = 0;
const SURFACE_PADDING_BOTTOM = 0;
// What stays on screen when collapsed (under the status bar): the tabs.
export const LIBRARY_TABS_BLOCK_HEIGHT = TABS_MARGIN_TOP + TABS_HEIGHT + SURFACE_PADDING_BOTTOM;
// First-render guess of the full height (corrected by onHeightChange), so
// the lists don't jump when the header is measured.
export const LIBRARY_HEADER_ESTIMATED_HEIGHT = SCREEN_TITLE_HEIGHT + INTRO_HEIGHT + LIBRARY_TABS_BLOCK_HEIGHT;
// Same as Discover's glow.
const GLOW_STRENGTH = 0.18;

const styles = StyleSheet.create({
  // Floats over the pages (LibraryScreen pads its lists by its height).
  surface: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    paddingHorizontal: spacing.lg,
    paddingBottom: SURFACE_PADDING_BOTTOM,
  },
  // Same row as Discover's title: right under the safe area, same height.
  titleRow: {
    height: SCREEN_TITLE_HEIGHT,
    justifyContent: 'center',
  },
  // Height under the title; the counts and the illustration are drawn over it.
  introArea: {
    height: INTRO_HEIGHT,
  },
  // One per tab, on top of each other: counts under the title, illustration at
  // the right, next to both.
  intro: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  counts: {
    flex: 1,
    alignSelf: 'flex-start',
    marginTop: SCREEN_TITLE_HEIGHT + 8,
    marginRight: spacing.md,
  },
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 27,
  },
  countText: {
    flexShrink: 1,
    marginLeft: 9,
  },
  countNumber: {
    fontFamily: typography.fonts.semibold,
    fontSize: typography.fontSizes.bodyLarge,
  },
  introImage: {
    width: IMAGE_SIZE,
    height: IMAGE_SIZE,
    resizeMode: 'contain',
  },
  segmented: {
    marginTop: TABS_MARGIN_TOP,
  },
});

export default memo(LibraryHeader);
