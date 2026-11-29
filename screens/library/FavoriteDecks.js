import React, { useEffect, useState, useRef, useMemo } from 'react';
import { View, Image } from 'react-native';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import { getFavoriteDecks, peekFavoriteDecks, addFavoriteDeck, removeFavoriteDeck } from '../../services/FavoriteService';
import SearchBar from '../../components/tools/SearchBar';
import FilterModal, { FilterModalButton } from '../../components/modals/FilterModal';
import DeckList from '../../components/lists/DeckList';
import { DelayedSpinner, ListEmptyState } from '../../components/skeleton/DeckSkeleton';
import { ICONS } from '../../theme/icons';
import { typography, fontSizes } from '../../theme/typography';
import { StyleSheet } from 'react-native';
import { getLanguages, languagesInUse } from '../../services/LanguageService';
import { useListBottomInset } from '../../components/ui/TabBarInset';

// First page size of this list (also its cache key).
const FAVORITE_DECKS_PAGE_SIZE = 50;

export default function FavoriteDecks() {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const listBottomInset = useListBottomInset(0, { automaticInsets: true });

  // Last seen first page (cache, no request): shown at once, refreshed behind.
  const peekedRef = useRef(peekFavoriteDecks(userId, FAVORITE_DECKS_PAGE_SIZE));
  const [favoriteDecks, setFavoriteDecks] = useState(() => (peekedRef.current || []).map((deck) => (deck.is_admin_created
    ? { ...deck, profiles: { ...deck.profiles, username: 'Knowia', image_url: null } }
    : deck)));
  const [loading, setLoading] = useState(() => !peekedRef.current);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sort, setSort] = useState('default');
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [filterModalVisible, setFilterModalVisible] = useState(false);
  const [selectedLanguages, setSelectedLanguages] = useState([]);
  const seenLanguageIdsRef = useRef(new Set());
  const [allLanguages, setAllLanguages] = useState([]);

  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const PAGE_SIZE = FAVORITE_DECKS_PAGE_SIZE;
  const fetchGenRef = useRef(0);

  const mapAdminDecks = (decks) =>
    (decks || []).map((deck) => {
      if (deck.is_admin_created) {
        return {
          ...deck,
          profiles: {
            ...deck.profiles,
            username: 'Knowia',
            image_url: null, // app_icon.png kullanılacak
          },
        };
      }
      return deck;
    });

  const fetchFavorites = async (opts = {}) => {
    const {
      forceRefresh = false,
      pageOverride = 0,
      append = false,
      sortOverride = sort,
      categorySortOrdersOverride = selectedCategories,
      languageIdsOverride = selectedLanguages,
      searchOverride = debouncedQuery,
      silent = false,
    } = opts;
    const requestGen = ++fetchGenRef.current;
    if (!append && !silent) setLoading(true);
    try {
      if (!userId) {
        setFavoriteDecks([]);
        setPage(0);
        setHasMore(false);
        return;
      }
      const decks = await getFavoriteDecks(userId, {
        page: pageOverride,
        limit: PAGE_SIZE,
        forceRefresh,
        searchQuery: searchOverride,
        sortBy: sortOverride,
        categorySortOrders: categorySortOrdersOverride,
        languageIds: languageIdsOverride,
      });
      if (requestGen !== fetchGenRef.current) return;
      const modifiedDecks = mapAdminDecks(decks);
      setFavoriteDecks((prev) => {
        if (!append) return modifiedDecks;
        const seen = new Set(prev.map((d) => d.id));
        const merged = [...prev];
        for (const deck of modifiedDecks) {
          if (deck?.id && !seen.has(deck.id)) {
            seen.add(deck.id);
            merged.push(deck);
          }
        }
        return merged;
      });
      setPage(pageOverride);
      setHasMore(modifiedDecks.length >= PAGE_SIZE);
    } finally {
      if (!append) setLoading(false);
    }
  };

  const loadMoreFavorites = async () => {
    if (!userId || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      await fetchFavorites({ pageOverride: nextPage, append: true });
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    getLanguages().then(setAllLanguages);
  }, []);

  useEffect(() => {
    // With the cached first page on screen, refresh it quietly (no loader).
    fetchFavorites({ forceRefresh: false, pageOverride: 0, append: false, silent: Boolean(peekedRef.current) });
  }, [userId]);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query.trim()), 350);
    return () => clearTimeout(id);
  }, [query]);

  // Search / filter changes only: the first load is the effect above (this
  // also ran on mount, so the list was requested twice and the loader came back).
  const filtersBootRef = useRef(true);
  useEffect(() => {
    if (filtersBootRef.current) { filtersBootRef.current = false; return; }
    if (!userId) return;
    fetchFavorites({
      forceRefresh: false,
      pageOverride: 0,
      append: false,
      sortOverride: sort,
      categorySortOrdersOverride: selectedCategories,
      languageIdsOverride: selectedLanguages,
      searchOverride: debouncedQuery,
    });
  }, [userId, debouncedQuery, sort, selectedCategories, selectedLanguages]);

  const handleAddFavoriteDeck = async (deckId) => {
    if (!userId) return;
    await addFavoriteDeck(userId, deckId);
    const decks = await getFavoriteDecks(userId, {
      page: 0,
      limit: PAGE_SIZE,
      forceRefresh: true,
      searchQuery: debouncedQuery,
      sortBy: sort,
      categorySortOrders: selectedCategories,
      languageIds: selectedLanguages,
    });
    const modifiedDecks = mapAdminDecks(decks);
    setFavoriteDecks(modifiedDecks);
    setPage(0);
    setHasMore(modifiedDecks.length >= PAGE_SIZE);
  };

  const handleRemoveFavoriteDeck = async (deckId) => {
    if (!userId) return;
    await removeFavoriteDeck(userId, deckId);
    const decks = await getFavoriteDecks(userId, {
      page: 0,
      limit: PAGE_SIZE,
      forceRefresh: true,
      searchQuery: debouncedQuery,
      sortBy: sort,
      categorySortOrders: selectedCategories,
      languageIds: selectedLanguages,
    });
    const modifiedDecks = mapAdminDecks(decks);
    setFavoriteDecks(modifiedDecks);
    setPage(0);
    setHasMore(modifiedDecks.length >= PAGE_SIZE);
  };

  const handleApplyFilters = (newSort, newCategories, newLanguages) => {
    setSort(newSort);
    setSelectedCategories(newCategories);
    setFilterModalVisible(false);
    setSelectedLanguages(newLanguages || []);
  };

  const filterLanguageOptions = useMemo(() => {
    for (const deck of favoriteDecks || []) {
      for (const dl of deck?.decks_languages || []) seenLanguageIdsRef.current.add(dl.language_id);
    }
    return languagesInUse(allLanguages, [], [...seenLanguageIdsRef.current, ...selectedLanguages]);
  }, [allLanguages, favoriteDecks, selectedLanguages]);

  return (
    <SafeAreaView edges={['left', 'right']} style={{ flex: 1, backgroundColor: colors.background, marginVertical: 10 }}>
      {loading ? (
        <DelayedSpinner style={styles.loadingContainer} />
      ) : favoriteDecks.length === 0 ? (
        <ListEmptyState
          icon={ICONS.favorite}
          text={t('library.addFavoriteDeckEmpty', 'Bir deste favorilere ekle')}
          style={{ flex: 1, marginTop: -150 }}
        />
      ) : (
        <DeckList
          decks={favoriteDecks}
          favoriteDecks={favoriteDecks.map((d) => d.id)}
          onToggleFavorite={async (deckId) => {
            if (
              favoriteDecks.some(
                (d) => d.id === deckId
              )
            ) {
              await handleRemoveFavoriteDeck(deckId);
            } else {
              await handleAddFavoriteDeck(deckId);
            }
          }}
          onPressDeck={(deck) =>
            navigation.navigate('DeckDetail', { deck })
          }
          ListHeaderComponent={
            <View
              style={{
                backgroundColor: colors.background,
                marginVertical: 8,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  width: '95%',
                  alignSelf: 'center',
                }}
              >
                <SearchBar
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t(
                    'common.searchPlaceholder',
                    'Favori destelerde ara...'
                  )}
                  style={{ flex: 1 }}
                />

                <FilterModalButton
                  onPress={() =>
                    setFilterModalVisible(true)
                  }
                />
              </View>
            </View>
          }
          refreshing={loading}
          onRefresh={() =>
            fetchFavorites({
              forceRefresh: true,
              pageOverride: 0,
              append: false,
            })
          }
          onEndReached={
            hasMore ? loadMoreFavorites : undefined
          }
          loadingMore={loadingMore}
          layoutMode="double"
          cardVariant="favorite"
          showPopularityBadge={false}
          contentPaddingBottom={listBottomInset}
          contentInsetAdjustmentBehavior="automatic"
        />
      )}

      <FilterModal
        visible={filterModalVisible}
        onClose={() => setFilterModalVisible(false)}
        currentSort={sort}
        currentCategories={selectedCategories}
        onApply={handleApplyFilters}
        showSortOptions={true}
        hideFavorites={true}
        hideAz={true}
        languages={filterLanguageOptions}
        currentLanguages={selectedLanguages}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 200,
    flexDirection: 'column',
    marginTop: -120,
  },
});
