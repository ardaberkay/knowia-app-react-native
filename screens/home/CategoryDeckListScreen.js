import { useState, useMemo, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { View, StyleSheet, Keyboard, Animated } from 'react-native';
import { Text, MAX_FONT_SIZE_MULTIPLIER } from '../../components/ui/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useHeaderHeight } from '@react-navigation/elements';
import { useTheme } from '../../theme/theme';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import SearchBar from '../../components/tools/SearchBar';
import DeckList from '../../components/lists/DeckList';
import { useAuth } from '../../contexts/AuthContext';
import { getDecksByCategory, withKnowiaAuthor } from '../../services/DeckService';
import { addFavoriteDeck, removeFavoriteDeck, getFavoriteDeckIds } from '../../services/FavoriteService';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { getCategoryConfig } from '../../components/ui/CategoryHeroHeader';
import FilterModal, { FilterModalButton } from '../../components/modals/FilterModal';
import { getLanguages, languagesInUse } from '../../services/LanguageService';
import { useListBottomInset } from '../../components/ui/TabBarInset';
import HeroPullBackdrop from '../../components/layout/HeroPullBackdrop';

// The hero floats over the list and collapses as it scrolls: icon, title and
// description slide up and fade, the search + filter row stays pinned under the
// navigation header. Bottom corners match Home's hero.
const HERO_RADIUS = 36;
// Visible space from the hero to the first cards (grid) or to the creator
// photo, which rises 16 above the community cards.
const HERO_LIST_GAP = 12;
const COMMUNITY_LIST_GAP = 10;
// Grid rows add 5 of their own above the first cards.
const GRID_ROW_PADDING = 5;
// Hero content starts below the transparent navigation header.
const HERO_TOP_SPACE = 108;
// Until the hero is measured (icon row + search row + paddings).
const HERO_ESTIMATED_HEIGHT = 268;
// Gap between the navigation header and the pinned search row.
const PINNED_SEARCH_GAP = 8;
// Far enough for any pull-to-refresh overscroll.
const MAX_PULL = 1000;
const HERO_GRADIENT_START = { x: 0, y: 0 };
const HERO_GRADIENT_END = { x: 1, y: 1 };
// Rows in the first frame: the hero covers the top, so about three rows show.
// Fewer rows = the push animation starts sooner (it waits for the first frame).
const FIRST_FRAME_ROWS = 3;
// If the push's transitionEnd never comes, start loading anyway after this.
const TRANSITION_FALLBACK_MS = 700;
// Hero and search row sizes per category, kept for the next visit (no jump
// from the estimated height to the measured one).
const heroLayoutCache = {};

export default function CategoryDeckListScreen({ route }) {
  const { category, title, decks: initialDecks, favoriteDecks: initialFavoriteDecks } = route.params || {};
  const navigation = useNavigation();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const insets = useSafeAreaInsets();
  const listBottomInset = useListBottomInset();
  const headerHeight = useHeaderHeight();

  // Drives the hero's collapse and HeroPullBackdrop natively from the list's offset.
  const scrollY = useRef(new Animated.Value(0)).current;
  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }),
    [scrollY]
  );
  const cachedLayout = heroLayoutCache[category];
  const [heroSize, setHeroSize] = useState(cachedLayout?.heroSize ?? null);
  const handleHeroLayout = useCallback((e) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setHeroSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
  }, []);
  // Search row's top inside the hero's content block.
  const [searchRowY, setSearchRowY] = useState(cachedLayout?.searchRowY ?? null);
  const handleSearchRowLayout = useCallback((e) => {
    const { y } = e.nativeEvent.layout;
    setSearchRowY((prev) => (prev === y ? prev : y));
  }, []);
  useEffect(() => {
    if (category && heroSize && searchRowY != null) {
      heroLayoutCache[category] = { heroSize, searchRowY };
    }
  }, [category, heroSize, searchRowY]);

  // Home hands over its decks, so the page can open with them and fetch the
  // full first page (plus languages, favourites and the filter sheet) once the
  // slide-in has finished; that work then doesn't land in the animation.
  const [ready, setReady] = useState(!(initialDecks && initialDecks.length));
  useEffect(() => {
    if (ready) return undefined;
    const done = () => setReady(true);
    const timer = setTimeout(done, TRANSITION_FALLBACK_MS);
    const unsubscribe = navigation.addListener('transitionEnd', (e) => {
      if (!e?.data?.closing) done();
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [ready, navigation]);

  const heroDimensions = useMemo(() => ({
    iconSize: 64,
    iconBorderRadius: 32,
    iconBorderWidth: 2,
    iconInnerSize: 28,
    titleFontSize: fontSizes.title1,
    subtitleFontSize: fontSizes.body,
    subtitleLineHeight: 20,
    heroContentMarginBottom: 20,
    heroIconMarginRight: 16,
    headerContentPaddingTop: 20,
    headerContentPaddingBottom: 20,
    headerContentPaddingHorizontal: 12,
    titleMarginBottom: 6,
    searchRowGap: 12,
    searchRowMarginTop: 8,
  }), []);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sort, setSort] = useState('default');
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [selectedLanguages, setSelectedLanguages] = useState([]);
  const seenLanguageIdsRef = useRef(new Set());
  const [filterModalVisible, setFilterModalVisible] = useState(false);
  const [favoriteDecks, setFavoriteDecks] = useState(initialFavoriteDecks || []);
  const [refreshing, setRefreshing] = useState(false);
  // true until the first page arrives (unless Home handed its decks over)
  const [loading, setLoading] = useState(!(initialDecks && initialDecks.length));
  const [decks, setDecks] = useState(initialDecks || []);
  const [allLanguages, setAllLanguages] = useState([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const PAGE_SIZE = 50;
  const fetchGenRef = useRef(0);
  const firstPageLoadedRef = useRef(false);
  const isProgressDeck = category === 'inProgressDecks';

  useEffect(() => {
    if (!ready) return;
    getLanguages().then(setAllLanguages).catch((e) => console.error('Error loading languages:', e));
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    if (!initialFavoriteDecks || initialFavoriteDecks.length === 0) {
      loadFavoriteDecks();
    }
  }, [ready]);

  useEffect(() => {
    if (initialFavoriteDecks) {
      setFavoriteDecks(initialFavoriteDecks);
    }
  }, [initialFavoriteDecks]);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(id);
  }, [search]);

  const loadFavoriteDecks = async () => {
    try {
      if (!userId) return;

      const ids = await getFavoriteDeckIds(userId);
      setFavoriteDecks(ids);
    } catch (error) {
      console.error('Error loading favorite decks:', error);
    }
  };

  const loadDecks = async (opts = {}) => {
    if (!category) return;

    const {
      forceRefresh = false,
      pageOverride = 0,
      append = false,
      sortOverride = sort,
      categorySortOrdersOverride = selectedCategories,
      languageIdsOverride = selectedLanguages,
      searchOverride = debouncedSearch,
    } = opts;

    const sortBy = ['az', 'default', 'popularity'].includes(sortOverride) ? sortOverride : 'default';
    const favoritesOnly = sortOverride === 'favorites';
    // A new first page starts a new generation; a load-more belongs to the
    // current one (so it never makes the first page's answer look stale).
    const requestGen = append ? fetchGenRef.current : ++fetchGenRef.current;

    try {
      if (!append) setLoading(true);
      const loadedDecks = await getDecksByCategory(userId, category, {
        page: pageOverride,
        limit: PAGE_SIZE,
        forceRefresh,
        searchQuery: searchOverride,
        sortBy,
        favoritesOnly,
        categorySortOrders: categorySortOrdersOverride,
        languageIds: languageIdsOverride,
      });
      if (requestGen !== fetchGenRef.current) return;
      const safeDecks = loadedDecks || [];
      setDecks((prev) => {
        if (!append) return safeDecks;
        const seen = new Set(prev.map((d) => d.id));
        const merged = [...prev];
        for (const deck of safeDecks) {
          if (deck?.id && !seen.has(deck.id)) {
            seen.add(deck.id);
            merged.push(deck);
          }
        }
        return merged;
      });
      setPage(pageOverride);
      if (!append) firstPageLoadedRef.current = true;
      setHasMore(safeDecks.length >= PAGE_SIZE);
    } catch (error) {
      console.error('Error loading decks:', error);
      if (requestGen === fetchGenRef.current && !append) {
        setDecks([]);
      }
      setHasMore(false);
    } finally {
      if (!append) setLoading(false);
    }
  };

  const loadMoreDecks = async () => {
    // The decks handed over from Home (3 or 10) are not a page: wait for the real first page.
    if (!category || loadingMore || loading || !hasMore || !firstPageLoadedRef.current) return;
    try {
      setLoadingMore(true);
      const nextPage = page + 1;
      await loadDecks({ pageOverride: nextPage, append: true, sortOverride: sort, searchOverride: debouncedSearch });
    } catch (error) {
      console.error('Error loading more decks:', error);
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  };

  const visibleDecks = useMemo(() => decks.map(withKnowiaAuthor), [decks]);

  const handleDeckPress = (deck) => {
    navigation.navigate('DeckDetail', { deck });
  };

  const handleToggleFavorite = async (deckId) => {
    try {
      if (!userId) return;

      const isFavorite = favoriteDecks.includes(deckId);

      if (isFavorite) {
        await removeFavoriteDeck(userId, deckId);
        setFavoriteDecks(prev => prev.filter(id => id !== deckId));
      } else {
        await addFavoriteDeck(userId, deckId);
        setFavoriteDecks(prev => [...prev, deckId]);
      }
    } catch (error) {
      console.error('Error toggling favorite:', error);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadFavoriteDecks(),
        loadDecks({ forceRefresh: true, pageOverride: 0, append: false }),
      ]);
    } catch (error) {
      console.error('Error refreshing:', error);
    } finally {
      setRefreshing(false);
    }
  };

  const handleApplyFilters = (newSort, newCategories, newLanguages) => {
    setSort(newSort);
    setSelectedCategories(newCategories);
    setFilterModalVisible(false);
    setSelectedLanguages(newLanguages || []);
  };

  useEffect(() => {
    if (!category || !ready) return;
    loadDecks({
      pageOverride: 0,
      append: false,
      sortOverride: sort,
      categorySortOrdersOverride: selectedCategories,
      languageIdsOverride: selectedLanguages,
      searchOverride: debouncedSearch,
    });
  }, [category, debouncedSearch, sort, selectedCategories, selectedLanguages, userId, ready]);

  const heroConfig = useMemo(() => getCategoryConfig(category, t), [category, t]);
  const heroGradientColors = useMemo(
    () => [...heroConfig.gradient, ...heroConfig.gradient.slice().reverse()],
    [heroConfig]
  );

  const gradientPaddingTop = HERO_TOP_SPACE - heroDimensions.headerContentPaddingTop;
  const heroHeight = heroSize?.h ?? HERO_ESTIMATED_HEIGHT;
  // How far the hero slides up: until the search row sits just under the header.
  const collapseDistance = searchRowY == null
    ? 1
    : Math.max(1, gradientPaddingTop + searchRowY - (headerHeight + PINNED_SEARCH_GAP));
  // Follows a pull-to-refresh down, slides up while scrolling, then stays pinned.
  const heroTranslateY = useMemo(() => scrollY.interpolate({
    inputRange: [-MAX_PULL, 0, collapseDistance],
    outputRange: [MAX_PULL, 0, -collapseDistance],
    extrapolate: 'clamp',
  }), [scrollY, collapseDistance]);
  const heroContentOpacity = useMemo(() => scrollY.interpolate({
    inputRange: [0, collapseDistance * 0.6],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  }), [scrollY, collapseDistance]);

  // The title moves into the header as the hero's own title fades out.
  const headerTitleOpacity = useMemo(() => scrollY.interpolate({
    inputRange: [collapseDistance * 0.6, collapseDistance],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  }), [scrollY, collapseDistance]);
  const screenTitle = title || t('home.allDecks', 'Tüm Desteler');
  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => (
        <Animated.Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          style={[styles.headerTitle, { opacity: headerTitleOpacity }]}
        >
          {screenTitle}
        </Animated.Text>
      ),
    });
  }, [navigation, headerTitleOpacity, screenTitle]);

  // Floats over the list. box-none + pointerEvents none on the static parts:
  // a drag on the hero still scrolls the list behind it; only search and
  // filter take touches.
  const heroHeader = useMemo(() => {
    const config = heroConfig;

    return (
      <Animated.View
        pointerEvents="box-none"
        style={[styles.heroContainer, { transform: [{ translateY: heroTranslateY }] }]}
        onLayout={handleHeroLayout}
      >
        <LinearGradient
          pointerEvents="box-none"
          colors={heroGradientColors}
          start={HERO_GRADIENT_START}
          end={HERO_GRADIENT_END}
          style={[styles.heroGradient, { paddingTop: gradientPaddingTop }]}
        >
          <View
            pointerEvents="box-none"
            style={[
            styles.headerContent,
            {
              paddingHorizontal: heroDimensions.headerContentPaddingHorizontal,
              paddingTop: heroDimensions.headerContentPaddingTop,
              paddingBottom: heroDimensions.headerContentPaddingBottom,
            }
          ]}>
            <Animated.View
              pointerEvents="none"
              style={[
              styles.heroContent,
              { marginBottom: heroDimensions.heroContentMarginBottom, opacity: heroContentOpacity }
            ]}>
              <View style={[styles.heroIconContainer, { marginRight: heroDimensions.heroIconMarginRight }]}>
                <View style={[
                  styles.iconCircle,
                  {
                    width: heroDimensions.iconSize,
                    height: heroDimensions.iconSize,
                    borderRadius: heroDimensions.iconBorderRadius,
                    borderWidth: heroDimensions.iconBorderWidth,
                  }
                ]}>
                  <PhosphorIcon icon={config.icon} size={heroDimensions.iconInnerSize} color="#fff" />
                </View>
              </View>
              <View style={styles.heroTextContainer}>
                <Text style={[
                  styles.heroTitle,
                  {
                    fontSize: heroDimensions.titleFontSize,
                    marginBottom: heroDimensions.titleMarginBottom,
                  }
                ]} numberOfLines={1} adjustsFontSizeToFit>
                  {screenTitle}
                </Text>
                <Text style={[
                  styles.heroSubtitle,
                  {
                    fontSize: heroDimensions.subtitleFontSize,
                    lineHeight: heroDimensions.subtitleLineHeight,
                  }
                ]}>
                  {config.description}
                </Text>
              </View>
            </Animated.View>

            <View
              pointerEvents="box-none"
              onLayout={handleSearchRowLayout}
              style={[
              styles.searchRow,
              {
                gap: heroDimensions.searchRowGap,
                marginTop: heroDimensions.searchRowMarginTop,
              }
            ]}>
              <SearchBar
                value={search}
                onChangeText={setSearch}
                placeholder={t('common.searchDeckPlaceholder', 'Deste ara...')}
                style={styles.searchBar}
                variant="light"
              />
              <FilterModalButton
                onPress={() => setFilterModalVisible(true)}
                variant="light"
              />
            </View>
          </View>
        </LinearGradient>
      </Animated.View>
    );
  }, [heroConfig, heroGradientColors, gradientPaddingTop, heroTranslateY, heroContentOpacity, title, search, t,
    heroDimensions, handleHeroLayout, handleSearchRowLayout]);

  const filterLanguageOptions = useMemo(() => {
    for (const deck of decks || []) {
      for (const dl of deck?.decks_languages || []) seenLanguageIdsRef.current.add(dl.language_id);
    }
    return languagesInUse(allLanguages, [], [...seenLanguageIdsRef.current, ...selectedLanguages]);
  }, [allLanguages, decks, selectedLanguages]);

  return (
    <SafeAreaView edges={['left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Behind the list: stretches the hero's top row when pulling to refresh. */}
      <HeroPullBackdrop
        scrollY={scrollY}
        heroSize={heroSize}
        colors={heroGradientColors}
        start={HERO_GRADIENT_START}
        end={HERO_GRADIENT_END}
      />

      <DeckList
        decks={visibleDecks}
        favoriteDecks={favoriteDecks}
        onToggleFavorite={handleToggleFavorite}
        onPressDeck={handleDeckPress}
        cardVariant={
          isProgressDeck
            ? 'inProgress'
            : 'favorite'
        }
        // community decks: wide cards; every other list: 2-column vertical cards
        layoutMode={category === 'communityDecks' ? 'horizontal' : 'double'}
        onScroll={onScroll}
        onScrollBeginDrag={() =>
          Keyboard.dismiss()
        }
        onEndReached={loadMoreDecks}
        refreshing={refreshing}
        onRefresh={handleRefresh}
        // The hero starts under the status bar; keep the spinner below it.
        progressViewOffset={insets.top}
        showPopularityBadge={false}
        loadingMore={loadingMore}
        loading={loading && decks.length === 0}
        contentPaddingTop={heroHeight + (category === 'communityDecks' ? COMMUNITY_LIST_GAP : HERO_LIST_GAP - GRID_ROW_PADDING)}
        contentPaddingBottom={listBottomInset}
        initialNumToRender={FIRST_FRAME_ROWS}
      />

      {heroHeader}

      {ready && (
      <FilterModal
        visible={filterModalVisible}
        onClose={() => setFilterModalVisible(false)}
        currentSort={sort}
        currentCategories={selectedCategories}
        onApply={handleApplyFilters}
        showSortOptions={true}
        languages={filterLanguageOptions}
        currentLanguages={selectedLanguages}
      />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerTitle: {
    color: '#fff',
    fontFamily: fonts.semibold,
    fontSize: fontSizes.bodyLarge,
  },
  heroContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
  },
  heroGradient: {
    borderBottomLeftRadius: HERO_RADIUS,
    borderBottomRightRadius: HERO_RADIUS,
    overflow: 'hidden',
    // paddingTop dinamik olarak uygulanacak
  },
  headerContent: {
    // paddingHorizontal, paddingTop, paddingBottom dinamik olarak uygulanacak
  },
  heroContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 12,
    // marginBottom dinamik olarak uygulanacak
  },
  heroIconContainer: {
    // marginRight dinamik olarak uygulanacak
  },
  iconCircle: {
    justifyContent: 'center',
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.3)',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    // width, height, borderRadius, borderWidth dinamik olarak uygulanacak
  },
  heroTextContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  heroTitle: {
    ...typography.styles.title2,
    color: '#fff',
    fontFamily: fonts.bold,
    letterSpacing: -0.5,
    // fontSize, marginBottom dinamik olarak uygulanacak
  },
  heroSubtitle: {
    ...typography.styles.subhead,
    color: 'rgba(255, 255, 255, 0.85)',
    fontFamily: fonts.medium,
    // fontSize, lineHeight dinamik olarak uygulanacak
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    // gap, marginTop dinamik olarak uygulanacak
  },
  searchBar: {
    flex: 1,
  },
});
