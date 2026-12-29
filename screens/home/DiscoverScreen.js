import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { Text } from '../../components/ui/AppText';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import CategoryTiles from '../../components/ui/CategoryTiles';
import TopGlow from '../../components/ui/TopGlow';
import DeckRow, { SectionHead } from '../../components/lists/DeckRow';
import DeckSuggestions from '../../components/lists/DeckSuggestions';
import { useListBottomInset, useTabScrollToTop } from '../../components/ui/TabBarInset';
import { useAuth } from '../../contexts/AuthContext';
import { getDiscoverDecks, peekDiscoverDecks, withKnowiaAuthor } from '../../services/DeckService';
import { addFavoriteDeck, getFavoriteDeckIds, removeFavoriteDeck } from '../../services/FavoriteService';
import { useTheme } from '../../theme/theme';
import { ICONS } from '../../theme/icons';
import { typography } from '../../theme/typography';
import { SCREEN_TITLE_HEIGHT, spacing } from '../../theme/layout';

const ROW_DECKS = 10;
const LIST_LIMIT = 50; // same list as the "Tümü" page, so that one opens from the cache
const ROWS = ['trend', 'new'];
const TITLE_FADE_DISTANCE = 34;
const TOP_FADE = 6; // how far the soft edge reaches below the status bar
const EDGE_DISTANCE = 60; // scrolled this far, the soft edge is fully there
const GLOW_FADE_DISTANCE = 120;

const toRow = (decks) => decks?.slice(0, ROW_DECKS).map(withKnowiaAuthor);

/** The Keşfet tab: suggestions for the person, Trend, the categories, the newest decks. */
export default function DiscoverScreen() {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const insets = useSafeAreaInsets();
  const listBottomInset = useListBottomInset();
  const scrollRef = useRef(null);
  useTabScrollToTop(scrollRef);
  const suggestionsRef = useRef(null);
  // The title row fades out on its way up, like Kitaplığım's.
  const scrollY = useRef(new Animated.Value(0)).current;
  const onScroll = useMemo(() => Animated.event(
    [{ nativeEvent: { contentOffset: { y: scrollY } } }],
    { useNativeDriver: true }
  ), [scrollY]);
  // At rest the light shows behind the clock; on the way up it gives way to
  // the soft edge that hides the page there.
  const { titleOpacity, glowOpacity, edgeOpacity } = useMemo(() => {
    const over = (distance, outputRange) => scrollY.interpolate({ inputRange: [0, distance], outputRange, extrapolate: 'clamp' });
    return {
      titleOpacity: over(TITLE_FADE_DISTANCE, [1, 0]),
      glowOpacity: over(GLOW_FADE_DISTANCE, [1, 0]),
      edgeOpacity: over(EDGE_DISTANCE, [0, 1]),
    };
  }, [scrollY]);

  // tab → decks; undefined while it loads for the first time
  const [rows, setRows] = useState(() => Object.fromEntries(
    ROWS.map((tab) => [tab, toRow(peekDiscoverDecks(userId, tab, 'all', LIST_LIMIT))]),
  ));
  const [favorites, setFavorites] = useState(() => new Set());
  const favoritesRef = useRef(favorites);
  favoritesRef.current = favorites;
  const [refreshing, setRefreshing] = useState(false);

  const loadRows = useCallback((force = false) => Promise.all(ROWS.map(async (tab) => {
    try {
      const decks = await getDiscoverDecks(userId, tab, 'all', LIST_LIMIT, force);
      setRows((prev) => ({ ...prev, [tab]: toRow(decks) }));
    } catch (error) {
      console.error('Error loading decks:', error);
      setRows((prev) => ({ ...prev, [tab]: prev[tab] || [] }));
    }
  })), [userId]);
  useEffect(() => { if (userId) loadRows(); }, [loadRows, userId]);

  // Hearts may have changed on another page.
  useFocusEffect(useCallback(() => {
    if (userId) getFavoriteDeckIds(userId).then((ids) => setFavorites(new Set(ids))).catch(() => {});
  }, [userId]));

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([loadRows(true), suggestionsRef.current?.refresh()]);
    setRefreshing(false);
  };

  const openDeck = useCallback((deck) => navigation.navigate('DeckDetail', { deck }), [navigation]);
  const openCategory = useCallback((category) => navigation.navigate('Search', { category }), [navigation]);
  const openTrend = useCallback(() => navigation.navigate('Discover', { tab: 'trend' }), [navigation]);
  const openNew = useCallback(() => navigation.navigate('Discover', { tab: 'new' }), [navigation]);

  const markFavorite = useCallback((deckId, on = true) => setFavorites((prev) => {
    const next = new Set(prev);
    if (on) next.add(deckId); else next.delete(deckId);
    return next;
  }), []);

  const toggleFavorite = useCallback(async (deckId) => {
    if (!userId) return;
    const wasFavorite = favoritesRef.current.has(deckId);
    markFavorite(deckId, !wasFavorite);
    try {
      await (wasFavorite ? removeFavoriteDeck : addFavoriteDeck)(userId, deckId);
    } catch (error) {
      console.error('Error toggling favorite:', error);
      markFavorite(deckId, wasFavorite);
    }
  }, [markFavorite, userId]);

  const renderRow = (tab, title, onAll) => (rows[tab]?.length === 0 ? null : (
    <DeckRow
      title={title}
      decks={rows[tab]}
      loading={!rows[tab]}
      ranked={tab === 'trend'}
      favorites={favorites}
      onAll={onAll}
      onPressDeck={openDeck}
      onToggleFavorite={toggleFavorite}
    />
  ));

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {/* same light as Kitaplığım and Profilim, fixed behind the page */}
      <TopGlow id="discoverTopGlow" color={colors.buttonColor} strength={0.18} height={insets.top + 210} opacity={glowOpacity} />
      <Animated.ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingTop: insets.top, paddingBottom: listBottomInset }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} progressViewOffset={insets.top} tintColor={colors.muted} />}
      >
        <Animated.View style={[styles.titleRow, { opacity: titleOpacity }]}>
          <Text style={[typography.styles.screenTitle, { color: colors.text }]}>{t('tabs.discover', 'Keşfet')}</Text>
          <Pressable
            onPress={() => navigation.navigate('Search')}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={t('common.searchDeckPlaceholder', 'Deste ara...')}
            style={({ pressed }) => pressed && styles.pressed}
          >
            <PhosphorIcon icon={ICONS.search} size={24} color={colors.text} />
          </Pressable>
        </Animated.View>
        <DeckSuggestions ref={suggestionsRef} userId={userId} onPressDeck={openDeck} onLiked={markFavorite} />
        {renderRow('trend', t('discover.tabs.trend', 'Trend'), openTrend)}
        <View style={styles.categories}>
          <SectionHead title={t('search.categories', 'Kategoriler')} />
          <CategoryTiles onPress={openCategory} />
        </View>
        {renderRow('new', t('discover.tabs.new', 'Yeni'), openNew)}
      </Animated.ScrollView>
      {/* the page dissolves on its way under the clock instead of being cut off */}
      <Animated.View pointerEvents="none" style={[styles.statusBar, { height: insets.top + TOP_FADE, opacity: edgeOpacity }]}>
        <LinearGradient
          colors={[colors.background, colors.background, `${colors.background}00`]}
          locations={[0, 0.62, 1]}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  titleRow: {
    height: SCREEN_TITLE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    marginBottom: 18,
  },
  pressed: { opacity: 0.6 },
  categories: { marginBottom: 32 },
  statusBar: { position: 'absolute', top: 0, left: 0, right: 0 },
});
