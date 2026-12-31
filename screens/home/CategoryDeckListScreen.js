import { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { StyleSheet, Keyboard, Animated, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '../../theme/theme';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import SearchBar from '../../components/tools/SearchBar';
import DeckList from '../../components/lists/DeckList';
import { useAuth } from '../../contexts/AuthContext';
import { getDecksByCategory, withKnowiaAuthor } from '../../services/DeckService';
import { addFavoriteDeck, removeFavoriteDeck, getFavoriteDeckIds } from '../../services/FavoriteService';
import ContinueDeckCard from '../../components/ui/ContinueDeckCard';
import { qk } from '../../lib/queryClient';
import { fontSizes, fonts } from '../../theme/typography';
import FilterModal, { FilterModalButton, filterCount } from '../../components/modals/FilterModal';
import { getLanguages, languagesInUse } from '../../services/LanguageService';
import { useListBottomInset, useStableHeaderHeight } from '../../components/ui/TabBarInset';

// The band at the top (search + filter, the title is the header's): one flat
// colour per list. It stays in place while the list scrolls under it and moves
// down with a pull-to-refresh.
const BAND_COLORS = {
  defaultDecks: '#4F62C4',
  inProgressDecks: '#EE6A32',
  communityDecks: '#07877F',
};
const BAND_RADIUS = 32;
const SEARCH_ROW_HEIGHT = 48;
const SEARCH_ROW_TOP = 8;
const SEARCH_ROW_BOTTOM = 20;
// Space from the band to the first cards (grid) or to the creator photo, which
// rises 16 above the community cards.
const LIST_GAP = 14;
const COMMUNITY_LIST_GAP = 10;
// Grid rows add 5 of their own above the first cards.
const GRID_ROW_PADDING = 5;
// Far enough for any pull-to-refresh overscroll.
const MAX_PULL = 1000;
// Android's refresh circle stops 24 below its offset: 8 below the band.
const ANDROID_SPINNER_RISE = 16;
// Rows in the first frame: about three rows show.
// Fewer rows = the push animation starts sooner (it waits for the first frame).
const FIRST_FRAME_ROWS = 3;
// If the push's transitionEnd never comes, start loading anyway after this.
const TRANSITION_FALLBACK_MS = 700;
// Sort keys the server doesn't have for a list.
const HIDDEN_SORTS = { inProgressDecks: ['popularity'] };

export default function CategoryDeckListScreen({ route }) {
  const { category, title, decks: initialDecks, favoriteDecks: initialFavoriteDecks, initialSearch = '', initialCategories = [] } = route.params || {};
  const navigation = useNavigation();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const listBottomInset = useListBottomInset();
  const headerHeight = useStableHeaderHeight();

  // Moves the band natively from the list's offset.
  const scrollY = useRef(new Animated.Value(0)).current;
  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }),
    [scrollY]
  );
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

  const [search, setSearch] = useState(initialSearch); // the search page's "Tümü" hands its search over
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [sort, setSort] = useState('default');
  const [selectedCategories, setSelectedCategories] = useState(initialCategories);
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

  const bandColor = BAND_COLORS[category] || BAND_COLORS.inProgressDecks;
  const bandHeight = headerHeight + SEARCH_ROW_TOP + SEARCH_ROW_HEIGHT + SEARCH_ROW_BOTTOM;
  const bandTranslateY = useMemo(() => scrollY.interpolate({
    inputRange: [-MAX_PULL, 0],
    outputRange: [MAX_PULL, 0],
    extrapolate: 'clamp',
  }), [scrollY]);
  // The band's colour lies over the cards that scroll under it. While pulling
  // down it gives way to the same colour behind the list, where the refresh
  // spinner shows.
  const bandCover = useMemo(() => scrollY.interpolate({
    inputRange: [-1, 0],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  }), [scrollY]);

  const screenTitle = title || t('home.allDecks', 'Tüm Desteler');
  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: screenTitle, headerTitleAlign: 'center', headerTitleStyle: styles.headerTitle });
  }, [navigation, screenTitle]);

  // Çalıştığım: the deck studied last (the server's order) gets the wide card,
  // unless the list is searched, filtered or sorted another way.
  const activeFilters = filterCount(selectedCategories, selectedLanguages);
  const showsContinue = isProgressDeck && !search.trim() && !debouncedSearch && !activeFilters && sort === 'default';
  const continueDeck = showsContinue ? visibleDecks[0] : null;
  const listDecks = useMemo(() => (showsContinue ? visibleDecks.slice(1) : visibleDecks), [showsContinue, visibleDecks]);

  // Languages of the decks being studied, first in the filter.
  const queryClient = useQueryClient();
  const ownLanguageIds = useMemo(() => {
    const own = isProgressDeck ? null : queryClient.getQueryData(qk.homeDecks(userId, 'inProgressDecks'))?.decks;
    return [...new Set((own || []).flatMap((deck) => (deck.decks_languages || []).map((dl) => dl.language_id)))];
  }, [isProgressDeck, queryClient, userId, filterModalVisible]);

  const filterLanguageOptions = useMemo(() => {
    for (const deck of decks || []) {
      for (const dl of deck?.decks_languages || []) seenLanguageIdsRef.current.add(dl.language_id);
    }
    return languagesInUse(allLanguages, [], [...seenLanguageIdsRef.current, ...selectedLanguages]);
  }, [allLanguages, decks, selectedLanguages]);

  return (
    <SafeAreaView edges={['left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Behind the list: the band again, continued upwards for a pull-to-refresh. */}
      <Animated.View
        pointerEvents="none"
        style={[styles.bandBehind, { backgroundColor: bandColor, height: MAX_PULL + bandHeight, transform: [{ translateY: bandTranslateY }] }]}
      />

      <DeckList
        decks={listDecks}
        ListHeaderComponent={continueDeck ? (
          <ContinueDeckCard deck={continueDeck} onPress={handleDeckPress} style={styles.continueCard} />
        ) : null}
        hideEmpty={Boolean(continueDeck)}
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
        // iOS: between the title and the search row, which moves down with the
        // pull. Android: the band stays, the circle comes out from under it.
        progressViewOffset={Platform.OS === 'ios' ? headerHeight : bandHeight - ANDROID_SPINNER_RISE}
        loadingMore={loadingMore}
        loading={loading && decks.length === 0}
        contentPaddingTop={bandHeight + (category === 'communityDecks' ? COMMUNITY_LIST_GAP : LIST_GAP - GRID_ROW_PADDING)}
        contentPaddingBottom={listBottomInset}
        initialNumToRender={FIRST_FRAME_ROWS}
      />

      {/* box-none: a drag on the band still scrolls the list behind it */}
      <Animated.View
        pointerEvents="box-none"
        style={[styles.band, { height: bandHeight, transform: [{ translateY: bandTranslateY }] }]}
      >
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.bandShape, { backgroundColor: bandColor, opacity: bandCover }]}
        />
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder={t('common.searchDeckPlaceholder', 'Deste ara...')}
          style={styles.searchBar}
          variant="light"
        />
        <FilterModalButton onPress={() => setFilterModalVisible(true)} variant="light" count={activeFilters} />
      </Animated.View>

      {ready && (
      <FilterModal
        visible={filterModalVisible}
        onClose={() => setFilterModalVisible(false)}
        currentSort={sort}
        currentCategories={selectedCategories}
        onApply={handleApplyFilters}
        hideSorts={HIDDEN_SORTS[category]}
        defaultSortLabel={category === 'defaultDecks' ? t('common.defaultOrder', 'Varsayılan') : undefined}
        languages={filterLanguageOptions}
        ownLanguageIds={ownLanguageIds}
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
  band: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: SEARCH_ROW_BOTTOM,
  },
  bandShape: {
    borderBottomLeftRadius: BAND_RADIUS,
    borderBottomRightRadius: BAND_RADIUS,
  },
  bandBehind: {
    position: 'absolute',
    top: -MAX_PULL,
    left: 0,
    right: 0,
    borderBottomLeftRadius: BAND_RADIUS,
    borderBottomRightRadius: BAND_RADIUS,
  },
  continueCard: {
    marginHorizontal: 12,
    marginTop: GRID_ROW_PADDING,
    marginBottom: 7,
  },
  searchBar: {
    flex: 1,
  },
});
