import { useState, useMemo, useEffect, useRef, useCallback, memo, startTransition } from 'react';
import { View, StyleSheet, Animated, Keyboard, Pressable } from 'react-native';
import Reanimated, { useSharedValue, useAnimatedStyle, withTiming, runOnJS } from 'react-native-reanimated';
// The chip row scrolls with the gesture handler's ScrollView so a drag
// cancels a chip's tap cleanly on both platforms.
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { MenuView } from '@expo/ui/community/menu';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useHeaderHeight } from '@react-navigation/elements';
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg';
import { useTheme } from '../../theme/theme';
import { useTranslation } from 'react-i18next';
import DeckList from '../../components/lists/DeckList';
import { useAuth } from '../../contexts/AuthContext';
import { getDiscoverDecks, peekDiscoverDecks, withKnowiaAuthor } from '../../services/DeckService';
import { addFavoriteDeck, removeFavoriteDeck } from '../../services/FavoriteService';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { SCREEN_TITLE_HEIGHT, spacing } from '../../theme/layout';
import { triggerHaptic } from '../../lib/hapticManager';
import { useListBottomInset, useTabScrollToTop } from '../../components/ui/TabBarInset';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';

// Tabs. `key` is the DeckService tab (it maps to get_discover_decks' sort):
//  trend     -> 'popular'       time-decayed score (favourites + people + starts)
//  unique    -> 'unique_starts' how many different people studied it
//  favorites -> 'favorites'     how many people favourited it
//  new       -> 'new'           newest first
// Only "Popüler" and "Beğenilen" take a time window; Trend weighs time itself.
const TABS = [
  { key: 'trend', labelKey: 'discover.tabs.trend', fallback: 'Trend', color: '#8B7CF6', icon: ICONS.trending },
  { key: 'unique', labelKey: 'discover.tabs.popular', fallback: 'Popüler', color: '#FF6B35', icon: ICONS.popular },
  { key: 'favorites', labelKey: 'discover.tabs.liked', fallback: 'Beğenilen', color: '#F5576C', icon: ICONS.favorite },
  { key: 'new', labelKey: 'discover.tabs.new', fallback: 'Yeni', color: '#2EC4A6', icon: ICONS.newDecks },
];
const TABS_WITH_TIME_FILTER = new Set(['unique', 'favorites']);
// Rolling windows on the server: year = 365d, month = 30d, week = 7d.
const TIME_FILTERS = [
  { key: 'all', labelKey: 'discover.time.all', fallback: 'Tümü' },
  { key: 'year', labelKey: 'discover.time.year', fallback: 'Yıllık' },
  { key: 'month', labelKey: 'discover.time.month', fallback: 'Aylık' },
  { key: 'week', labelKey: 'discover.time.week', fallback: 'Haftalık' },
];
// Card badge per tab: what the list is ranked by.
const BADGE_BY_TAB = { trend: 'trend', unique: 'people', favorites: 'likes' };

const TITLE_HEIGHT = SCREEN_TITLE_HEIGHT;
const CHIPS_HEIGHT = 52;
// Softer than Profile's glow (0.26).
const GLOW_STRENGTH = 0.18;
const EMPTY_FAVORITES = [];
const EMPTY_DECKS = [];
const CHIP_SELECT_TIMING = { duration: 120 };
const dismissKeyboard = () => Keyboard.dismiss();
const bucketKeyFor = (tab, tf) => `${tab}_${TABS_WITH_TIME_FILTER.has(tab) ? tf : 'all'}`;

const sameDeckList = (a, b) => (
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((d, i) => {
    const o = b[i];
    return d.id === o.id
      && d.is_favorite === o.is_favorite
      && d.card_count === o.card_count
      && d.favorite_count === o.favorite_count
      && d.unique_started_count === o.unique_started_count
      && d.name === o.name;
  })
);

// One radial light per tab colour, stacked; the selected tab's layer is shown.
// Memoised so switching tabs never rebuilds the 4 SVG trees.
const GlowLayer = memo(function GlowLayer({ id, color, opacity, height }) {
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { height, opacity }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={id} cx="50%" cy="0%" rx="70%" ry="100%" fx="50%" fy="0%">
            <Stop offset="0" stopColor={color} stopOpacity={GLOW_STRENGTH} />
            <Stop offset="0.5" stopColor={color} stopOpacity={GLOW_STRENGTH * 0.4} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
});

// Tab chip. The selected colour changes on the UI thread the moment the
// finger lifts, so the chip answers at once even while JS is busy (first
// open, list swap). React catches up behind it. No press scale or fade.
// The selected look is a layer over the plain chip: same padding and content,
// tab colour and white text, faded in by `selectedIndex`.
const DiscoverChip = memo(function DiscoverChip({ tab, index, label, selected, selectedIndex, mutedColor, textColor, onPress }) {
  const selectedStyle = useAnimatedStyle(() => ({
    opacity: withTiming(selectedIndex.value === index ? 1 : 0, CHIP_SELECT_TIMING),
  }));

  const tap = useMemo(() => Gesture.Tap()
    .maxDistance(12)
    .maxDuration(2000)
    .onEnd((_event, success) => {
      if (!success) return;
      selectedIndex.value = index;
      runOnJS(onPress)(tab.key);
    }), [index, onPress, selectedIndex, tab.key]);

  return (
    <GestureDetector gesture={tap}>
      <Reanimated.View
        accessible
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        accessibilityLabel={label}
        onAccessibilityTap={() => onPress(tab.key)}
        style={[styles.chip, styles.chipIdle]}
      >
        <PhosphorIcon icon={tab.icon} size={15} color={mutedColor} />
        <Text style={[styles.chipText, { color: textColor }]}>
          {label}
        </Text>
        <Reanimated.View
          pointerEvents="none"
          style={[styles.chip, styles.chipSelected, { backgroundColor: tab.color }, selectedStyle]}
        >
          <PhosphorIcon icon={tab.icon} size={15} color="#FFFFFF" />
          <Text style={[styles.chipText, styles.chipTextSelected]}>
            {label}
          </Text>
        </Reanimated.View>
      </Reanimated.View>
    </GestureDetector>
  );
});

export default function DiscoverScreen() {
  const navigation = useNavigation();
  // Rendered both as a bottom tab ("DiscoverTab", own title) and as a pushed
  // stack screen ("Discover", under a transparent native header).
  const isTab = useRoute().name === 'DiscoverTab';
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const insets = useSafeAreaInsets();
  const listBottomInset = useListBottomInset();
  const nativeHeaderHeight = useHeaderHeight();

  // `activeTab` updates urgently (chip colour, glow, time pill on the first frame);
  // `listTab` updates inside startTransition so swapping the 50-card list never blocks the tap.
  const [activeTab, setActiveTab] = useState('trend');
  const [listTab, setListTab] = useState('trend');
  const [timeFilter, setTimeFilter] = useState('all');
  const [listTimeFilter, setListTimeFilter] = useState('all');
  // Trend and Yeni always load "all": the window only applies to the others.
  const effectiveTimeFilter = TABS_WITH_TIME_FILTER.has(activeTab) ? timeFilter : 'all';
  const listEffectiveTimeFilter = TABS_WITH_TIME_FILTER.has(listTab) ? listTimeFilter : 'all';
  const [refreshing, setRefreshing] = useState(false);

  // Peek all 4 tabs from the query cache (disk/RAM, no request) so cached tabs
  // show immediately on the first tap without flashing a skeleton.
  const [initialCache] = useState(() => {
    const map = {};
    const loaded = new Set();
    for (const tab of TABS) {
      const cached = peekDiscoverDecks(userId, tab.key, 'all', 50);
      if (cached) {
        const key = bucketKeyFor(tab.key, 'all');
        map[key] = cached;
        loaded.add(key);
      }
    }
    return { map, loaded };
  });
  const [loadedBuckets, setLoadedBuckets] = useState(() => initialCache.loaded);
  const [decksMap, setDecksMap] = useState(() => initialCache.map);
  const decksMapRef = useRef(decksMap);
  decksMapRef.current = decksMap;
  const activeStateRef = useRef({ tab: activeTab, timeFilter: effectiveTimeFilter, rawTimeFilter: timeFilter });
  activeStateRef.current = { tab: activeTab, timeFilter: effectiveTimeFilter, rawTimeFilter: timeFilter };

  const loadTabData = useCallback(async (tab, tf, forceRefresh = false) => {
    const effectiveTf = TABS_WITH_TIME_FILTER.has(tab) ? tf : 'all';
    const key = bucketKeyFor(tab, effectiveTf);
    try {
      const decks = await getDiscoverDecks(userId, tab, effectiveTf, 50, forceRefresh);
      const next = decks || [];
      setDecksMap((prev) => (sameDeckList(prev[key], next) ? prev : { ...prev, [key]: next }));
    } catch (error) {
      console.error('Error loading decks:', error);
      setDecksMap((prev) => (prev[key] ? prev : { ...prev, [key]: [] }));
    } finally {
      setLoadedBuckets((prev) => (prev.has(key) ? prev : new Set([...prev, key])));
    }
  }, [userId]);

  const ensureBucketPeeked = useCallback((tab, tf) => {
    const effectiveTf = TABS_WITH_TIME_FILTER.has(tab) ? tf : 'all';
    const key = bucketKeyFor(tab, effectiveTf);
    if (decksMapRef.current[key]) return;
    const peeked = peekDiscoverDecks(userId, tab, effectiveTf, 50);
    if (peeked) {
      decksMapRef.current = { ...decksMapRef.current, [key]: peeked };
      setDecksMap((prev) => (prev[key] ? prev : { ...prev, [key]: peeked }));
      setLoadedBuckets((prev) => (prev.has(key) ? prev : new Set([...prev, key])));
    }
  }, [userId]);

  useEffect(() => {
    ensureBucketPeeked(activeTab, effectiveTimeFilter);
    loadTabData(activeTab, effectiveTimeFilter, false);
  }, [activeTab, effectiveTimeFilter, ensureBucketPeeked, loadTabData]);

  const listBucketKey = bucketKeyFor(listTab, listEffectiveTimeFilter);
  const isListLoading = !loadedBuckets.has(listBucketKey);

  const displayDecks = useMemo(() => {
    if (isListLoading) return EMPTY_DECKS;
    let decks = decksMap[listBucketKey] || EMPTY_DECKS;
    // "Beğenilen" lists only decks someone (other than the owner) favourited.
    if (listTab === 'favorites') decks = decks.filter((deck) => Number(deck.favorite_count) > 0);
    return decks.map(withKnowiaAuthor);
  }, [isListLoading, listTab, listBucketKey, decksMap]);

  const handleDeckPress = useCallback((deck) => {
    navigation.navigate('DeckDetail', { deck });
  }, [navigation]);

  const handleToggleFavorite = useCallback(async (deckId) => {
    try {
      if (!userId) return;
      const { tab, timeFilter: tf } = activeStateRef.current;
      const currentList = decksMapRef.current[bucketKeyFor(tab, tf)] || EMPTY_DECKS;
      const deck = currentList.find(d => d.id === deckId);
      const isFavorite = deck?.is_favorite === true;
      const updateDeckInLists = (nextFav) => {
        setDecksMap(prev => {
          const updated = {};
          for (const key of Object.keys(prev)) {
            updated[key] = prev[key].map(d => (d.id === deckId ? { ...d, is_favorite: nextFav } : d));
          }
          return updated;
        });
      };
      if (isFavorite) {
        await removeFavoriteDeck(userId, deckId);
        updateDeckInLists(false);
      } else {
        await addFavoriteDeck(userId, deckId);
        updateDeckInLists(true);
      }
    } catch (error) {
      console.error('Error toggling favorite:', error);
    }
  }, [userId]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const { tab, timeFilter: tf } = activeStateRef.current;
      await loadTabData(tab, tf, true);
    } catch (error) {
      console.error('Error refreshing:', error);
    } finally {
      setRefreshing(false);
    }
  }, [loadTabData]);

  // ─── Header ───
  // Tab: own "Keşfet" title that scrolls away; the chip row stays pinned.
  // Stack: the native header shows the title, so only the chips are drawn.
  const topInset = isTab ? insets.top : nativeHeaderHeight;
  const titleHeight = isTab ? TITLE_HEIGHT : 0;
  const headerHeight = topInset + titleHeight + CHIPS_HEIGHT;

  const listRef = useRef(null);
  useTabScrollToTop(listRef);
  const scrollY = useRef(new Animated.Value(0)).current;
  const handleScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }),
    [scrollY]
  );
  // All native-driven: the header slides up by the title's height, the title
  // and glow fade out, and a solid background fades in under the chips so the
  // list never shows through.
  // Made once per height (not on every render: new interpolations rebuild the
  // native animation nodes; the screen re-renders on every list / tab change).
  const collapse = Math.max(1, titleHeight);
  const { headerTranslate, titleOpacity, glowFade, solidOpacity } = useMemo(() => ({
    headerTranslate: scrollY.interpolate({ inputRange: [0, collapse], outputRange: [0, -titleHeight], extrapolate: 'clamp' }),
    titleOpacity: scrollY.interpolate({ inputRange: [0, collapse * 0.7], outputRange: [1, 0], extrapolate: 'clamp' }),
    glowFade: scrollY.interpolate({ inputRange: [0, collapse * 1.5], outputRange: [1, 0], extrapolate: 'clamp' }),
    solidOpacity: scrollY.interpolate({ inputRange: [0, collapse], outputRange: [0, 1], extrapolate: 'clamp' }),
  }), [collapse, scrollY, titleHeight]);

  // Glow colour follows the selected tab (cross-fade, native driver).
  const tabIndex = TABS.findIndex((tab) => tab.key === activeTab);
  const tabAnim = useRef(new Animated.Value(Math.max(0, tabIndex))).current;
  // The chips' selected colour, on the UI thread: a tap sets it at once, and
  // this keeps it in step when the tab changes any other way.
  const selectedChip = useSharedValue(Math.max(0, tabIndex));
  useEffect(() => {
    selectedChip.value = Math.max(0, tabIndex);
  }, [selectedChip, tabIndex]);
  useEffect(() => {
    Animated.timing(tabAnim, { toValue: Math.max(0, tabIndex), duration: 280, useNativeDriver: true }).start();
  }, [tabAnim, tabIndex]);
  const tabGlowOpacity = useMemo(() => TABS.map((_tab, i) => tabAnim.interpolate({
    inputRange: [i - 1, i, i + 1],
    outputRange: [0, 1, 0],
    extrapolate: 'clamp',
  })), [tabAnim]);

  const handleTabPress = useCallback((key) => {
    if (key === activeStateRef.current.tab) return;
    triggerHaptic('selection');
    setActiveTab(key);
    listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
    startTransition(() => {
      ensureBucketPeeked(key, activeStateRef.current.rawTimeFilter);
      setListTab(key);
    });
  }, [ensureBucketPeeked]);

  // Time window menu: a native menu laid over the pill (the pill's width
  // follows its label, so the trigger takes the measured size).
  const [timePillSize, setTimePillSize] = useState({ width: 0, height: 0 });
  const onTimePillLayout = useCallback((e) => {
    const { width, height } = e.nativeEvent.layout;
    setTimePillSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);
  const selectTimeFilter = useCallback((key) => {
    triggerHaptic('selection');
    setTimeFilter(key);
    listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
    startTransition(() => {
      ensureBucketPeeked(activeStateRef.current.tab, key);
      setListTimeFilter(key);
    });
  }, [ensureBucketPeeked]);
  const activeTime = TIME_FILTERS.find((f) => f.key === timeFilter) || TIME_FILTERS[0];
  const showTimePill = TABS_WITH_TIME_FILTER.has(activeTab);

  const renderTimePill = () => (
    <View>
    <View
      onLayout={onTimePillLayout}
      pointerEvents="none"
      style={[styles.timePill, { backgroundColor: 'rgba(255, 255, 255, 0.08)' }]}
    >
      <PhosphorIcon icon={ICONS.calendar} size={14} color={colors.muted} />
      <Text style={[styles.timePillText, { color: colors.text }]} numberOfLines={1}>
        {t(activeTime.labelKey, activeTime.fallback)}
      </Text>
      <PhosphorIcon icon={ICONS.dropdown} size={12} color={colors.muted} />
    </View>
    <MenuView
      actions={TIME_FILTERS.map((f) => ({
        id: f.key,
        title: t(f.labelKey, f.fallback),
        state: f.key === timeFilter ? 'on' : 'off',
      }))}
      onOpenMenu={() => triggerHaptic('selection')}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event !== timeFilter) selectTimeFilter(nativeEvent.event);
      }}
      style={StyleSheet.absoluteFill}
    >
      <View style={timePillSize} />
    </MenuView>
    </View>
  );

  const renderHeader = () => (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.header, { height: headerHeight, transform: [{ translateY: headerTranslate }] }]}
    >
      {/* Solid background, visible once the list scrolls under the header. */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, opacity: solidOpacity }]}
      />
      {/* Soft light from the top, tinted by the selected tab. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: glowFade }]}>
        {TABS.map((tab, i) => (
          <GlowLayer
            key={tab.key}
            id={`discoverGlow_${tab.key}`}
            color={tab.color}
            height={headerHeight + 40}
            opacity={tabGlowOpacity[i]}
          />
        ))}
      </Animated.View>

      <View style={{ height: topInset }} />

      {/* Title row: "Keşfet" and, on the right, the time window (Popüler /
          Beğenilen only) and the search. It scrolls away with the title. */}
      {isTab ? (
        <Animated.View style={[styles.titleRow, { height: titleHeight, opacity: titleOpacity }]}>
          <Text style={[styles.title, { color: colors.text }]}>{t('tabs.discover', 'Keşfet')}</Text>
          <View style={styles.titleRight}>
            {showTimePill ? renderTimePill() : null}
            <Pressable
              onPress={() => navigation.navigate('Search')}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={t('common.searchDeckPlaceholder', 'Deste ara...')}
              style={({ pressed }) => [styles.searchButton, pressed && styles.searchButtonPressed]}
            >
              <PhosphorIcon icon={ICONS.search} size={19} color={colors.text} />
            </Pressable>
          </View>
        </Animated.View>
      ) : null}

      <View style={[styles.chipsRow, { height: CHIPS_HEIGHT }]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          delaysContentTouches={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.chipsContent}
          style={{ flex: 1 }}
        >
          {TABS.map((tab, i) => (
            <DiscoverChip
              key={tab.key}
              tab={tab}
              index={i}
              selectedIndex={selectedChip}
              label={t(tab.labelKey, tab.fallback)}
              selected={tab.key === activeTab}
              mutedColor={colors.muted}
              textColor={colors.text}
              onPress={handleTabPress}
            />
          ))}
        </ScrollView>

        {/* Pushed-screen variant has no title row: the pill sits here. */}
        {!isTab && showTimePill ? renderTimePill() : null}
      </View>
    </Animated.View>
  );

  return (
    <SafeAreaView edges={['left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.listContainer}>
        <DeckList
          listRef={listRef}
          decks={displayDecks}
          favoriteDecks={EMPTY_FAVORITES}
          onToggleFavorite={handleToggleFavorite}
          onPressDeck={handleDeckPress}
          cardVariant="favorite"
          layoutMode="double"
          loading={isListLoading}
          onScrollBeginDrag={dismissKeyboard}
          onScroll={handleScroll}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          showPopularityBadge={BADGE_BY_TAB[listTab] || false}
          contentPaddingTop={headerHeight + 8}
          progressViewOffset={headerHeight}
          contentPaddingBottom={listBottomInset}
          // 4 rows (8 decks) in the first frame: about 6 show, the push starts sooner
          initialNumToRender={4}
        />
      </View>

      {renderHeader()}

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  listContainer: {
    flex: 1,
  },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
  },
  title: {
    ...typography.styles.screenTitle,
  },
  titleRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  searchButtonPressed: {
    opacity: 0.6,
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 14,
  },
  chipsContent: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  chipText: {
    fontSize: fontSizes.subhead,
    fontFamily: fonts.bold,
  },
  chipIdle: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  chipSelected: {
    ...StyleSheet.absoluteFill,
  },
  chipTextSelected: {
    color: '#FFFFFF',
  },
  timePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  timePillText: {
    fontSize: fontSizes.footnote,
    fontFamily: fonts.semibold,
  },
});
