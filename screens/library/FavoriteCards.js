import { useEffect, useMemo, useState, useRef, useCallback, memo } from 'react';
import { View, FlatList, Alert, Keyboard, RefreshControl, ActivityIndicator, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import { getFavoriteCards, peekFavoriteCards, addFavoriteCard, removeFavoriteCard } from '../../services/FavoriteService';
import { deleteCard, getCardDetail, filterCardsWhileSearching, normSearchText } from '../../services/CardService';
import SearchBar from '../../components/tools/SearchBar';
import FilterIcon from '../../components/modals/CardFilterIcon';
import CardListItem from '../../components/lists/CardList';
import { useFocusEffect } from '@react-navigation/native';
import { isSpeechAvailable, useSpeakText } from '../../lib/speech';
import CardDetailSheet, { CardStackSlider } from '../../components/layout/CardDetailView';
import { DelayedSpinner, ListEmptyState } from '../../components/skeleton/DeckSkeleton';
import { ICONS } from '../../theme/icons';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import { useListBottomInset } from '../../components/ui/TabBarInset';

// Default shallow memo: the screen passes stable callbacks, so a row
// re-renders only when its card, favourite or read-aloud state changes.
const MemoizedFavCardItem = memo(({ item, isFavorite, isSpeaking, onPress, onToggleFavorite, onSpeak }) => (
  <View style={styles.cardRow}>
    <CardListItem
      question={item.question}
      answer={item.answer}
      status={item.status}
      isFavorite={isFavorite}
      isSpeaking={isSpeaking}
      onPress={() => onPress(item)}
      onToggleFavorite={() => onToggleFavorite(item.id)}
      onSpeak={onSpeak ? () => onSpeak(item) : undefined}
    />
  </View>
));

// First page size of this list (also its cache key).
const FAVORITE_CARDS_PAGE_SIZE = 50;
const cardKeyExtractor = (item) => item.id?.toString();

export default function FavoriteCards() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { showSuccess, showError } = useSnackbarHelpers();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const listBottomInset = useListBottomInset(0, { automaticInsets: true });

  const PAGE_SIZE = FAVORITE_CARDS_PAGE_SIZE;
  // Last seen first page (cache, no request): shown at once, refreshed behind.
  const peekedRef = useRef(peekFavoriteCards(userId, FAVORITE_CARDS_PAGE_SIZE));
  const firstLoadRef = useRef(true);
  const [cards, setCards] = useState(() => (peekedRef.current || []).map((card) => ({ ...card, status: card.status || 'new' })));
  const [loading, setLoading] = useState(() => !peekedRef.current);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState('');
  // the search the cards on screen were loaded for (see filterCardsWhileSearching)
  const [cardsSearch, setCardsSearch] = useState('');
  const [sort, setSort] = useState('original');
  const [selectedCard, setSelectedCard] = useState(null);
  // Detail sheet: selectedCard is its content, detailVisible opens / closes it.
  const [detailVisible, setDetailVisible] = useState(false);
  const [favoriteCards, setFavoriteCards] = useState(() => (peekedRef.current || []).map((card) => card.id));
  const latestDetailFetchRef = useRef(null);
  const flatListRef = useRef(null);
  const serverSearchRef = useRef('');
  const favFetchGenRef = useRef(0);
  const firstPageInFlightRef = useRef(false);
  const loadingMoreRef = useRef(false); // two end-reached events in one frame load one page
  const debouncedQueryFetchBootRef = useRef(true);
  // Read by the stable handlers below (current values without new identities).
  const favoriteCardsRef = useRef(favoriteCards);
  favoriteCardsRef.current = favoriteCards;
  const selectedCardRef = useRef(selectedCard);
  selectedCardRef.current = selectedCard;
  const [refreshing, setRefreshing] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const favoriteCardsSet = useMemo(() => new Set(favoriteCards), [favoriteCards]);
  const visibleCards = useMemo(() => filterCardsWhileSearching(cards, query, cardsSearch), [cards, query, cardsSearch]);

  const fetchData = useCallback(async (silent = false, forceRefresh = false, sortOverride = null) => {
    if (!userId) {
      setCards([]);
      setFavoriteCards([]);
      return;
    }
    const currentSort = sortOverride ?? sort;
    const sortBy = ['original', 'az'].includes(currentSort) ? currentSort : 'original';
    const filter = ['learned', 'unlearned'].includes(currentSort) ? currentSort : null;
    const searchArg = serverSearchRef.current || null;
    const fetchId = ++favFetchGenRef.current;
    firstPageInFlightRef.current = true;
    if (!silent) setLoading(true);
    try {
      const cardsData = await getFavoriteCards(userId, 0, PAGE_SIZE, forceRefresh, sortBy, filter, searchArg);
      if (fetchId !== favFetchGenRef.current) return;
      // status comes with the rows (list_favorite_cards RPC)
      const cardsWithProgress = (cardsData || []).map(card => ({
        ...card,
        status: card.status || 'new',
      }));
      setCards(cardsWithProgress);
      setCardsSearch(searchArg || '');
      setFavoriteCards(cardsWithProgress.map(card => card.id));
      setPage(0);
      setHasMore((cardsData || []).length >= PAGE_SIZE);
    } catch (e) {
      if (fetchId === favFetchGenRef.current) {
        setCards([]);
        setFavoriteCards([]);
      }
    } finally {
      if (fetchId === favFetchGenRef.current) firstPageInFlightRef.current = false;
      if (!silent) setLoading(false);
    }
  }, [userId, sort]);

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || loading || !userId || loadingMoreRef.current) return;
    // a first page (often a silent search) is still loading: no next page yet
    if (firstPageInFlightRef.current) return;
    // A new search is on its way: don't load the next page of the old one
    // (that was the loader under the instantly filtered results).
    if (normSearchText(query) !== normSearchText(cardsSearch)) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const loadGen = favFetchGenRef.current;
    try {
      const nextPage = page + 1;
      const sortBy = ['original', 'az'].includes(sort) ? sort : 'original';
      const filter = ['learned', 'unlearned'].includes(sort) ? sort : null;
      const cardsData = await getFavoriteCards(userId, nextPage, PAGE_SIZE, false, sortBy, filter, serverSearchRef.current || null);
      if (loadGen !== favFetchGenRef.current) return;
      if (!cardsData || cardsData.length === 0) {
        setHasMore(false);
        return;
      }
      const newCards = cardsData.map(card => ({
        ...card,
        status: card.status || 'new',
      }));
      if (loadGen !== favFetchGenRef.current) return;
      setCards(prev => {
        const seen = new Set(prev.map(c => c.id));
        const merged = [...prev];
        for (const card of newCards) {
          if (card?.id != null && !seen.has(card.id)) {
            seen.add(card.id);
            merged.push(card);
          }
        }
        return merged;
      });
      setFavoriteCards(prev => [...new Set([...prev, ...newCards.map(c => c.id)])]);
      setPage(nextPage);
      setHasMore(cardsData.length >= PAGE_SIZE);
    } catch (e) {
      setHasMore(false);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, loadingMore, loading, page, userId, query, cardsSearch]);
  // Stable for the list and the slider (loadMore changes with its state).
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;
  const handleEndReached = useCallback(() => loadMoreRef.current(), []);

  // fetchData changes with the sort; the effects below must not re-run for
  // that (a sort change loads its own page, see the filter's onChange).
  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchDataRef.current(true, true);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    // First load with the cached page on screen: quiet refresh (no loader).
    fetchDataRef.current(firstLoadRef.current && Boolean(peekedRef.current));
    firstLoadRef.current = false;
  }, [userId]);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    if (debouncedQueryFetchBootRef.current) {
      debouncedQueryFetchBootRef.current = false;
      return;
    }
    if (!userId) return;
    serverSearchRef.current = debouncedQuery;
    fetchDataRef.current(true, false);
  }, [debouncedQuery, userId]);

  const fetchAndSetCardDetail = useCallback(async (card) => {
    if (!card) {
      setSelectedCard(null);
      return;
    }
    const cardId = card.id;
    latestDetailFetchRef.current = cardId;
    setSelectedCard(card);
    try {
      const detail = await getCardDetail(cardId);
      if (latestDetailFetchRef.current === cardId && detail) {
        setSelectedCard(prev => prev?.id === cardId ? { ...prev, ...detail } : prev);
      }
    } catch (e) {
      // keep lightweight data
    }
  }, []);

  const openDetail = useCallback((card) => {
    fetchAndSetCardDetail(card);
    setDetailVisible(true);
  }, [fetchAndSetCardDetail]);

  // Stable (refs): a new identity would re-render every visible row.
  const handleToggleFavoriteCard = useCallback(async (cardId) => {
    if (!userId) return;
    const wasFavorite = favoriteCardsRef.current.includes(cardId);

    if (wasFavorite) {
      setFavoriteCards(prev => prev.filter(id => id !== cardId));
      setCards(prev => prev.filter(c => c.id !== cardId));
      // No longer a favourite: it leaves this page, close its sheet.
      if (selectedCardRef.current?.id === cardId) setDetailVisible(false);
    } else {
      setFavoriteCards(prev => [...prev, cardId]);
    }

    try {
      wasFavorite ? await removeFavoriteCard(userId, cardId) : await addFavoriteCard(userId, cardId);
    } catch (e) {
      if (wasFavorite) {
        fetchDataRef.current(false, true);
      } else {
        setFavoriteCards(prev => prev.filter(id => id !== cardId));
      }
    }
  }, [userId]);

  const handleDeleteCard = async (cardId) => {
    Alert.alert(
      t('cardDetail.deleteConfirmation', 'Kart Silinsin mi?'),
      t('cardDetail.deleteConfirm', 'Kartı silmek istediğinize emin misiniz?'),
      [
        { text: t('cardDetail.cancel', 'İptal'), style: 'cancel' },
        {
          text: t('cardDetail.delete', 'Sil'),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteCard(cardId);
              setCards(prev => prev.filter(c => c.id !== cardId));
              setFavoriteCards(prev => prev.filter(id => id !== cardId));
              if (selectedCard && selectedCard.id === cardId) setDetailVisible(false);
              showSuccess(t('cardDetail.deleteSuccess', 'Kart başarıyla silindi'));
            } catch (e) {
              showError(t('cardDetail.deleteError', 'Kart silinemedi'));
            }
          }
        }
      ]
    );
  };


  // Read-aloud of the question in the card's own deck language (cards come
  // from different decks); one state for the whole list.
  const { speakingKey, speak: speakText, stop: stopSpeaking } = useSpeakText(null);
  const handleSpeakCard = useCallback((item) => {
    speakText(`list_${item.id}`, item.question, 'front', item.deck?.id ?? item.deck_id ?? null);
  }, [speakText]);
  useFocusEffect(useCallback(() => () => stopSpeaking(), [stopSpeaking]));

  const renderFavCardItem = useCallback(({ item }) => (
    <MemoizedFavCardItem
      item={item}
      isFavorite={favoriteCardsSet.has(item.id)}
      isSpeaking={speakingKey === `list_${item.id}`}
      onPress={openDetail}
      onToggleFavorite={handleToggleFavoriteCard}
      onSpeak={isSpeechAvailable ? handleSpeakCard : undefined}
    />
  ), [favoriteCardsSet, speakingKey, openDetail, handleToggleFavoriteCard, handleSpeakCard]);

  const handleSortChange = useCallback((newSort) => {
    setSort(newSort);
    if (flatListRef.current) {
      flatListRef.current.scrollToOffset({ offset: 0, animated: false });
    }
    serverSearchRef.current = query.trim();
    fetchDataRef.current(false, false, newSort);
  }, [query]);

  const favListHeader = useMemo(() => (
    <>
      {/* Browse the cards; back to the first card on a new search / filter. */}
      {cards.length > 0 ? (
        <CardStackSlider
          key={`${debouncedQuery}|${sort}`}
          cards={visibleCards}
          onOpenDetail={openDetail}
          onEndReached={handleEndReached}
        />
      ) : null}
      <View style={styles.searchContainer}>
        <SearchBar
          value={query}
          onChangeText={setQuery}
          placeholder={t('common.searchPlaceholder', 'Favori kartlarda ara...')}
          style={styles.searchBar}
        />
        <FilterIcon
          value={sort}
          onChange={handleSortChange}
          hideFavorites={true}
          hideAz={true}
        />
      </View>
    </>
  ), [cards.length, debouncedQuery, handleEndReached, handleSortChange, openDetail, query, sort, t, visibleCards]);

  const favListEmpty = useMemo(() => (
    <ListEmptyState icon={ICONS.favorite} text={t('cardDetail.addToDeck', 'Desteye bir kart ekle')} style={styles.emptyState} />
  ), [t]);

  // The list's other props kept stable too (the list is a pure component).
  const contentContainerStyle = useMemo(() => ({ flexGrow: 1, paddingBottom: listBottomInset }), [listBottomInset]);
  const refreshControl = useMemo(
    () => <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />,
    [onRefresh, refreshing]
  );
  const listFooter = useMemo(() => (loadingMore ? (
    <View style={styles.listFooterLoading}>
      <ActivityIndicator size="small" color={colors.text} />
    </View>
  ) : null), [colors.text, loadingMore]);

  return (
    <SafeAreaView edges={['left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
      {loading ? (
        <DelayedSpinner style={styles.loadingContainer} />
      ) : (
        <FlatList
          ref={flatListRef}
          data={visibleCards}
          keyExtractor={cardKeyExtractor}
          showsVerticalScrollIndicator={false}
          // iOS: starts below the see-through header (SCROLL_EDGE_HEADER);
          // the automatic inset also covers the bottom safe area.
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={contentContainerStyle}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          onScrollBeginDrag={Keyboard.dismiss}
          refreshControl={refreshControl}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={favListHeader}
          ListEmptyComponent={favListEmpty}
          renderItem={renderFavCardItem}
          extraData={speakingKey}
          ListFooterComponent={listFooter}
          removeClippedSubviews={true}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={11}
          updateCellsBatchingPeriod={50}
        />
      )}

      <CardDetailSheet
        card={selectedCard}
        visible={detailVisible}
        onDismiss={() => setDetailVisible(false)}
        isFavorite={Boolean(selectedCard && favoriteCardsSet.has(selectedCard.id))}
        onToggleFavorite={(card) => handleToggleFavoriteCard(card.id)}
        onDelete={userId && selectedCard?.deck?.user_id === userId ? (card) => handleDeleteCard(card.id) : undefined}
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
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  searchBar: {
    flex: 1,
  },
  cardRow: {
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  emptyState: {
    minHeight: 300,
  },
  listFooterLoading: {
    paddingVertical: 16,
    alignItems: 'center',
  },
});
