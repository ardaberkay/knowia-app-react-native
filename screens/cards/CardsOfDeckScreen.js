import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { View, StyleSheet, FlatList, Alert, RefreshControl, Pressable, ActivityIndicator } from 'react-native';
import { Text } from '../../components/ui/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/theme';
import { fontSizes, fonts } from '../../theme/typography';
import { DelayedSpinner, ListEmptyState } from '../../components/skeleton/DeckSkeleton';
import { useTranslation } from 'react-i18next';
import CardListItem from '../../components/lists/CardList';
import SearchBar from '../../components/tools/SearchBar';
import FilterIcon from '../../components/modals/CardFilterIcon';
import CardDetailSheet, { CardStackSlider } from '../../components/layout/CardDetailView';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../../contexts/AuthContext';
import * as BlockService from '../../services/BlockService';
import { deleteCard, getCardsByDeck, getCardDetail, peekCardsByDeck, filterCardsWhileSearching, normSearchText } from '../../services/CardService';
import { addFavoriteCard, removeFavoriteCard } from '../../services/FavoriteService';
import { invalidateCache } from '../../services/CacheService';
import ReportModal from '../../components/modals/ReportModal';
import { triggerHaptic } from '../../lib/hapticManager';
import { LinearGradient } from 'expo-linear-gradient';
import Reanimated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { useListBottomInset } from '../../components/ui/TabBarInset';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { isSpeechAvailable, useSpeakText } from '../../lib/speech';

const AnimatedPressable = Reanimated.createAnimatedComponent(Pressable);

// One row of the list. Default shallow memo: the screen passes stable
// callbacks, so a row re-renders only when its card, favourite or
// read-aloud state changes.
const MemoizedDeckCard = React.memo(({
  item,
  isFavorite,
  isSpeaking,
  onPress,
  onToggleFavorite,
  onSpeak,
}) => (
  <View style={styles.cardListItem}>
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


const sameCardRows = (a, b) => a.length === b.length && a.every((card, i) => {
  const other = b[i];
  return card.id === other.id && card.status === other.status && card.question === other.question
    && card.answer === other.answer && card.image === other.image;
});

const cardKeyExtractor = (item) => item.id?.toString();
const PAGE_SIZE = 50;

export default function DeckCardsScreen({ route, navigation }) {
  const { deck } = route.params;
  const { colors } = useTheme();
  const { showSuccess, showError } = useSnackbarHelpers();
  const [cards, setCards] = useState([]);
  const [search, setSearch] = useState('');
  // the search the cards on screen were loaded for (see filterCardsWhileSearching)
  const [cardsSearch, setCardsSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [favoriteCards, setFavoriteCards] = useState([]);
  const [cardSort, setCardSort] = useState('original');
  const [selectedCard, setSelectedCard] = useState(null);
  // Detail sheet: selectedCard is its content, detailVisible opens / closes it.
  const [detailVisible, setDetailVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const flatListRef = useRef(null);
  const dataFetchedRef = useRef(false);
  const latestDetailFetchRef = useRef(null);
  const serverSortRef = useRef('original');
  const serverFilterRef = useRef(null);
  const serverSearchRef = useRef('');
  const cardsFetchGenRef = useRef(0);
  const debouncedSearchFetchBootRef = useRef(true);
  const favoriteCardsRef = useRef(new Set());
  // Refs, not state: the list calls loadMore from an earlier render (e.g. on
  // its first, empty render, before the first page has even been requested),
  // so `loading` / `loadingMore` can be stale. Without these guards page 2 was
  // requested at once and, when it came back first (first visit, no cache),
  // showed up as the list until page 1 replaced it.
  const loadingMoreRef = useRef(false);
  const firstPageInFlightRef = useRef(false);
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [reportModalAlreadyCodes, setReportModalAlreadyCodes] = useState([]);
  const [reportCardId, setReportCardId] = useState(null);
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const showFullScreenLoading = loading && cards.length === 0;
  const visibleCards = useMemo(() => filterCardsWhileSearching(cards, search, cardsSearch), [cards, search, cardsSearch]);
  // Slider height, so an empty search / filter result keeps the search bar in place.
  const [sliderHeight, setSliderHeight] = useState(0);
  const insets = useSafeAreaInsets();
  const listBottomInset = useListBottomInset(0, { automaticInsets: true });
  const addCardFabPressed = useSharedValue(0);

  const addCardFabAnimatedStyle = useAnimatedStyle(() => {
    const springConfig = { mass: 0.5, damping: 30, stiffness: 400 };
    return {
      transform: [{ scale: withSpring(addCardFabPressed.value ? 0.92 : 1, springConfig) }],
      opacity: withSpring(addCardFabPressed.value ? 0.85 : 1, springConfig),
    };
  });

  useEffect(() => {
    favoriteCardsRef.current = new Set(favoriteCards);
  }, [favoriteCards]);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(id);
  }, [search]);

  const fetchData = useCallback(async (silent = false, options = {}) => {
    const {
      sort: sortOverride,
      filter: filterOverride,
      forceRefresh = false,
      search: searchOverride,
      // Back on the screen: refresh the first page but keep the pages loaded
      // after it, so the list doesn't shrink back to 50 cards under the user.
      keepLoadedPages = false,
    } = options || {};

    const nextSearch = searchOverride !== undefined
      ? String(searchOverride ?? '').trim()
      : serverSearchRef.current;
    serverSearchRef.current = nextSearch;

    const requestedSort = ['original', 'az'].includes(sortOverride) ? sortOverride : serverSortRef.current;
    const nextFilter = (filterOverride === null)
      ? null
      : (['fav', 'unlearned', 'learned'].includes(filterOverride) ? filterOverride : serverFilterRef.current);
    const nextSort = nextFilter ? 'original' : requestedSort;

    const fetchId = ++cardsFetchGenRef.current;
    firstPageInFlightRef.current = true;

    if (!silent) setLoading(true);
    try {
      const cardsData = await getCardsByDeck(deck.id, 0, PAGE_SIZE, nextSort, forceRefresh, userId, nextFilter || undefined, nextSearch || null);
      if (fetchId !== cardsFetchGenRef.current) return;

      // status and is_favorite come with the rows (list_cards RPC)
      const favoriteCardIds = new Set(cardsData.filter(c => c.is_favorite).map(c => c.id));
      const cardsWithProgress = cardsData.map(card => ({
        ...card,
        status: card.status || 'new'
      }));

      if (fetchId !== cardsFetchGenRef.current) return;
      serverSortRef.current = nextSort;
      serverFilterRef.current = nextFilter;
      setCardsSearch(nextSearch);
      dataFetchedRef.current = true;

      const onScreen = cardsRef.current;
      if (keepLoadedPages && onScreen.length > PAGE_SIZE && cardsWithProgress.length >= PAGE_SIZE) {
        // Fresh first page + the later pages already on screen (minus any
        // card the fresh page now holds); page / hasMore stay as they are.
        const freshIds = new Set(cardsWithProgress.map(c => c.id));
        const rest = onScreen.slice(PAGE_SIZE).filter(c => !freshIds.has(c.id));
        const merged = [...cardsWithProgress, ...rest];
        const restIds = new Set(rest.map(c => c.id));
        const restFavorites = [...favoriteCardsRef.current].filter(id => restIds.has(id));
        setCards(prev => (sameCardRows(prev, merged) ? prev : merged));
        setFavoriteCards([...new Set([...favoriteCardIds, ...restFavorites])]);
        return;
      }

      // Same cards as on screen (e.g. the cached list shown first): keep the
      // current list so nothing flashes or jumps back.
      setCards(prev => (sameCardRows(prev, cardsWithProgress) ? prev : cardsWithProgress));
      setFavoriteCards(prev => {
        const next = Array.from(favoriteCardIds);
        return prev.length === next.length && next.every(id => prev.includes(id)) ? prev : next;
      });
      setPage(0);
      setHasMore(cardsData.length >= PAGE_SIZE);
    } catch (e) {
      console.error("Error fetching deck cards:", e);
      if (fetchId === cardsFetchGenRef.current) {
        setCards([]);
        setFavoriteCards([]);
      }
    } finally {
      if (fetchId === cardsFetchGenRef.current) firstPageInFlightRef.current = false;
      if (!silent) setLoading(false);
    }
  }, [deck.id, userId]);

  useEffect(() => {
    if (debouncedSearchFetchBootRef.current) {
      debouncedSearchFetchBootRef.current = false;
      return;
    }
    if (!deck?.id) return;
    fetchData(true, {
      sort: serverSortRef.current,
      filter: serverFilterRef.current,
      search: debouncedSearch,
    });
  }, [debouncedSearch, fetchData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchData(false, { forceRefresh: true });
    setRefreshing(false);
  }, [fetchData]);

  const loadMore = useCallback(async () => {
    if (!dataFetchedRef.current || loadingMoreRef.current) return;
    // a first page (often a silent search) is still loading: no next page yet
    if (firstPageInFlightRef.current) return;
    // A new search is on its way: don't load the next page of the old one
    // (that was the loader under the instantly filtered results).
    if (normSearchText(search) !== normSearchText(cardsSearch)) return;
    if (!hasMore || loadingMore || loading) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const loadGen = cardsFetchGenRef.current;
    try {
      const nextPage = page + 1;
      const cardsData = await getCardsByDeck(deck.id, nextPage, PAGE_SIZE, serverSortRef.current, false, userId, serverFilterRef.current || undefined, serverSearchRef.current || null);
      if (loadGen !== cardsFetchGenRef.current) return;
      if (cardsData.length === 0) {
        setHasMore(false);
        return;
      }

      const newFavIds = new Set(cardsData.filter(c => c.is_favorite).map(c => c.id));
      const newCards = cardsData.map(card => ({
        ...card,
        status: card.status || 'new'
      }));

      if (loadGen !== cardsFetchGenRef.current) return;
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
      setFavoriteCards(prev => [...new Set([...prev, ...Array.from(newFavIds)])]);
      setPage(nextPage);
      setHasMore(cardsData.length >= PAGE_SIZE);
    } catch (e) {
      console.error("Error loading more cards:", e);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, loadingMore, loading, page, deck.id, userId, search, cardsSearch]);

  useEffect(() => {
    dataFetchedRef.current = false;
    serverSortRef.current = 'original';
    serverFilterRef.current = null;
    serverSearchRef.current = '';
    debouncedSearchFetchBootRef.current = true;
    setCardSort('original');
    setSearch('');
    setDebouncedSearch('');
    // Last list from the cache (even if stale) shows at once; the fresh one
    // replaces it silently, so re-entering the screen shows no loader.
    const cached = peekCardsByDeck(deck.id, userId);
    if (cached?.length) {
      setCards(cached.map(card => ({ ...card, status: card.status || 'new' })));
      setFavoriteCards(cached.filter(c => c.is_favorite).map(c => c.id));
      setHasMore(cached.length >= PAGE_SIZE);
    }
    fetchData(!!cached?.length, { sort: 'original', filter: null, search: '' });
  }, [deck.id, fetchData]);

  useFocusEffect(
    useCallback(() => {
      if (dataFetchedRef.current) {
        fetchData(true, { keepLoadedPages: true });
      }
    }, [fetchData])
  );

  // Stable for the list and the slider (loadMore changes with its state).
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;
  const handleEndReached = useCallback(() => loadMoreRef.current(), []);

  // Ref (favoriteCardsRef) effect'ten sonra güncellenir; liste ilk render'da ref'e bakarsa
  // favori ikonları bir kare gecikmeli/boş kalır. isFavorite için state ile aynı commit'te güncellenen Set kullan.
  const favoriteIdSet = useMemo(() => new Set(favoriteCards), [favoriteCards]);

  const handleSortChange = useCallback((newSort) => {
    setCardSort(newSort);
    if (flatListRef.current) {
      flatListRef.current.scrollToOffset({ offset: 0, animated: false });
    }
    const isFilter = ['fav', 'unlearned', 'learned'].includes(newSort);
    const isSort = ['original', 'az'].includes(newSort);

    const nextFilter = isFilter ? newSort : null;
    const nextSort = isFilter ? 'original' : (isSort ? newSort : serverSortRef.current);

    const filterChanged = serverFilterRef.current !== nextFilter;
    const sortChanged = serverSortRef.current !== nextSort;

    if (filterChanged || sortChanged) {
      // Filtre/sıralama geçişleri sessiz olsun (ikon kaybolmasın, loader çıkmasın)
      fetchData(true, { sort: nextSort, filter: nextFilter, search: search.trim() });
    }
  }, [fetchData, search]);

  const openReportCardModal = useCallback(async (card) => {
    if (!userId || !card) return;
    try {
      const codes = await BlockService.getMyReportReasonCodesForTarget(userId, 'card', card.id);
      setReportModalAlreadyCodes(codes || []);
      setReportCardId(card.id);
      setReportModalVisible(true);
    } catch (e) {
      showError(t('moderation.alreadyReported', 'Zaten şikayet ettiniz') || e?.message);
    }
  }, [userId, t, showError]);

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

  const handleToggleFavoriteCard = useCallback(async (cardId) => {
    if (!userId) return;
    const wasFavorite = favoriteCardsRef.current.has(cardId);
    setFavoriteCards(prev => wasFavorite ? prev.filter(id => id !== cardId) : [...prev, cardId]);
    try {
      wasFavorite ? await removeFavoriteCard(userId, cardId) : await addFavoriteCard(userId, cardId);
      // Bu ekranda favoriler/unfavorite sonrası "fav" filtresi ve cache tutarlılığı için deck card cache'ini temizle.
      await invalidateCache(`cards_deck_${deck.id}`);

      // Favoriler filtresindeyken unfavorite olduysa kartı listeden düşür.
      if (serverFilterRef.current === 'fav' && wasFavorite) {
        setCards(prev => prev.filter(c => c.id !== cardId));
      }

      // Favoriler filtresindeyken favorite eklediyse, sıralama en yeni favori üstte olacak şekilde server'dan tazele.
      if (serverFilterRef.current === 'fav' && !wasFavorite) {
        fetchData(true, { sort: 'original', filter: 'fav', forceRefresh: true, search: search.trim() });
      }
    } catch (e) {
      setFavoriteCards(prev => wasFavorite ? [...prev, cardId] : prev.filter(id => id !== cardId));
    }
  }, [userId, deck.id, fetchData, search]);

  // --- Detail sheet ---
  const openDetail = useCallback((card) => {
    fetchAndSetCardDetailRef.current(card);
    setDetailVisible(true);
  }, []);

  const handleSheetEdit = useCallback((card) => {
    navigation.navigate('EditCard', { card, deck, returnKey: route.key });
  }, [deck, navigation, route.key]);

  const handleSheetDelete = useCallback((card) => {
    Alert.alert(
      t('cardDetail.warningTitle', 'Uyarı'),
      t('cardDetail.deleteConfirm', 'Kartı silmek istediğinize emin misiniz?'),
      [
        { text: t('common.cancel', 'İptal'), style: 'cancel' },
        {
          text: t('common.delete', 'Sil'),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteCard(card.id);
              setDetailVisible(false);
              setCards((prev) => prev.filter((c) => c.id !== card.id));
              showSuccess(t('cardDetail.deleteSuccess', 'Kart başarıyla silindi'));
            } catch (e) {
              showError(t('cardDetail.deleteError', 'Kart silinemedi'));
            }
          },
        },
      ]
    );
  }, [showError, showSuccess, t]);

  // Back from the edit page with the saved card.
  const editedCard = route.params?.editedCard;
  useEffect(() => {
    if (!editedCard) return;
    navigation.setParams({ editedCard: undefined });
    cardDetailsRef.current.set(editedCard.id, editedCard);
    setCards((prev) => prev.map((c) => (c.id === editedCard.id ? { ...c, ...editedCard } : c)));
    setSelectedCard((prev) => ({ ...(prev || {}), ...editedCard, isFullDataLoaded: true }));
    setDetailVisible(true);
  }, [editedCard, navigation]);

  // Full card details (image, example, note) fetched for the detail view, by
  // id. Kept out of `cards` on purpose: writing them into the list re-rendered
  // the whole screen on every card change while swiping the detail carousel.
  const cardDetailsRef = useRef(new Map());

  const fetchAndSetCardDetail = useCallback(async (card) => {
    if (!card) {
      setSelectedCard(null);
      return;
    }
    const cardId = card.id;
    latestDetailFetchRef.current = cardId;
    const cached = cardDetailsRef.current.get(cardId);
    if (cached) {
      setSelectedCard({ ...card, ...cached, isFullDataLoaded: true });
      return;
    }
    // Show the light data (question / answer) right away, details when loaded.
    setSelectedCard(card);
    if (card.isFullDataLoaded) return;
    try {
      const detail = await getCardDetail(cardId);
      if (!detail) return;
      cardDetailsRef.current.set(cardId, detail);
      if (latestDetailFetchRef.current === cardId) {
        setSelectedCard((prev) => (prev?.id === cardId ? { ...prev, ...detail, isFullDataLoaded: true } : prev));
      }
    } catch (e) {
      console.error("Kart detayları çekilemedi:", e);
    }
  }, []);

  const fetchAndSetCardDetailRef = useRef(fetchAndSetCardDetail);
  fetchAndSetCardDetailRef.current = fetchAndSetCardDetail;

  const handleListItemPress = openDetail;

  // Read-aloud of the question: one state for the whole list (one card at a time).
  const { speakingKey, speak: speakText, stop: stopSpeaking } = useSpeakText(deck?.id ?? null);
  const handleSpeakCard = useCallback((item) => {
    speakText(`list_${item.id}`, item.question, 'front');
  }, [speakText]);
  useFocusEffect(useCallback(() => () => stopSpeaking(), [stopSpeaking]));

  const renderCardItem = useCallback(({ item }) => (
    <MemoizedDeckCard
      item={item}
      isFavorite={favoriteIdSet.has(item.id)}
      isSpeaking={speakingKey === `list_${item.id}`}
      onPress={handleListItemPress}
      onToggleFavorite={handleToggleFavoriteCard}
      onSpeak={isSpeechAvailable ? handleSpeakCard : undefined}
    />
  ), [favoriteIdSet, speakingKey, handleListItemPress, handleToggleFavoriteCard, handleSpeakCard]);

  // Known on the first render (session + deck params): no wait for the list.
  const showAddCardFab =
    Boolean(userId) &&
    deck.user_id === userId &&
    !deck.is_shared;

  // The add-card FAB (~56 tall) sits at the bottom; leave room for it.
  const listContentPaddingBottom = listBottomInset + (showAddCardFab ? 76 : 0);

  const listFooter = useMemo(() => {
    if (!loadingMore) return null;
    return (
      <View style={styles.listFooterLoading} accessibilityRole="progressbar" accessibilityLabel={t('common.loading', 'Yükleniyor')}>
        <ActivityIndicator size="small" color={colors.text} />
      </View>
    );
  }, [loadingMore, colors.text, t]);

  const isDeckOwner = Boolean(userId && deck.user_id === userId);

  // The list's props are kept stable (memoized), so the list (a pure
  // component) skips the screen's renders that don't touch it: the detail
  // sheet opening / closing, the report sheet, favourites of other rows.
  const contentContainerStyle = useMemo(
    () => ({ flexGrow: 1, paddingBottom: listContentPaddingBottom }),
    [listContentPaddingBottom]
  );
  const refreshControl = useMemo(
    () => <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />,
    [onRefresh, refreshing]
  );
  const handleSliderLayout = useCallback((e) => setSliderHeight(e.nativeEvent.layout.height), []);
  const listHeader = useMemo(() => (
    <>
      {/* Browse the cards; re-mounted (back to the first card) when the
          search or filter changes the list. */}
      {visibleCards.length > 0 ? (
        <View onLayout={handleSliderLayout}>
          <CardStackSlider
            key={`${debouncedSearch}|${cardSort}`}
            cards={visibleCards}
            deck={deck}
            onOpenDetail={openDetail}
            onEndReached={handleEndReached}
          />
        </View>
      ) : sliderHeight > 0 ? (
        <View style={{ height: sliderHeight }} />
      ) : null}
      <View style={styles.cardsBlurSearchContainer}>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder={t('common.searchPlaceholder', 'Kartlarda ara...')}
          style={styles.searchBar}
        />
        <FilterIcon
          value={cardSort}
          onChange={handleSortChange}
        />
      </View>
    </>
  ), [cardSort, debouncedSearch, deck, handleEndReached, handleSliderLayout, handleSortChange, openDetail, search, sliderHeight, t, visibleCards]);
  const listEmpty = useMemo(() => (
    <View style={styles.noDecksEmpty} pointerEvents="none">
      <ListEmptyState icon={ICONS.stack} text={t('cardDetail.addToDeck', 'Desteye bir kart ekle')} />
    </View>
  ), [t]);

  return (
    <>
        <View style={{ flex: 1, backgroundColor: colors.background }}>

          {/* --- ALT KATMAN: KARTLAR LİSTESİ --- 
              (Hiçbir zaman ekrandan silinmez (unmount olmaz), arkada hazır bekler. 
              Böylece scroll pozisyonu asla kaybolmaz.) 
          */}
          <View style={{ flex: 1, minHeight: 0 }}>
            {showFullScreenLoading ? (
              <DelayedSpinner style={styles.loadingContainer} />
            ) : (
              <FlatList
                ref={flatListRef}
                data={visibleCards}
                keyExtractor={cardKeyExtractor}
                showsVerticalScrollIndicator={false}
                contentInsetAdjustmentBehavior="automatic"
                contentContainerStyle={contentContainerStyle}
                refreshControl={refreshControl}
                ListHeaderComponent={listHeader}
                ListEmptyComponent={listEmpty}
                renderItem={renderCardItem}
                extraData={speakingKey}
                onEndReached={handleEndReached}
                onEndReachedThreshold={0.5}
                ListFooterComponent={listFooter}
                removeClippedSubviews={true}
                initialNumToRender={8}
                maxToRenderPerBatch={8}
                windowSize={11}
                updateCellsBatchingPeriod={50}
              />
            )}
          </View>

          {showAddCardFab && (
            <AnimatedPressable
              accessibilityRole="button"
              accessibilityLabel={t('deckDetail.addCard', 'Kart Ekle')}
              style={[styles.addCardFab, addCardFabAnimatedStyle, { bottom: insets.bottom + 24 }]}
              onPressIn={() => {
                addCardFabPressed.value = 1;
              }}
              onPressOut={() => {
                addCardFabPressed.value = 0;
              }}
              onPress={() => {
                triggerHaptic('light');
                requestAnimationFrame(() => {
                  navigation.navigate('AddCard', { deck });
                });
              }}
            >
              <LinearGradient
                colors={['#F98A21', '#FF6B35']}
                locations={[0, 0.99]}
                style={styles.addCardFabGradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
              >
                <PhosphorIcon icon={ICONS.add} size={26} color="#FFFFFF" />
                <Text style={styles.addCardFabLabel} numberOfLines={1}>
                  {t('deckDetail.addCard', 'Kart Ekle')}
                </Text>
              </LinearGradient>
            </AnimatedPressable>
          )}

        </View>

      <CardDetailSheet
        card={selectedCard}
        deck={deck}
        visible={detailVisible}
        onDismiss={() => setDetailVisible(false)}
        isFavorite={Boolean(selectedCard && favoriteIdSet.has(selectedCard.id))}
        onToggleFavorite={(card) => handleToggleFavoriteCard(card.id)}
        onReport={isDeckOwner ? undefined : openReportCardModal}
        onEdit={isDeckOwner ? handleSheetEdit : undefined}
        onDelete={isDeckOwner ? handleSheetDelete : undefined}
        showCreatedAt={isDeckOwner}
      />

      <ReportModal
        visible={reportModalVisible}
        onClose={() => { setReportModalVisible(false); setReportCardId(null); }}
        reportType="card"
        alreadyReportedCodes={reportModalAlreadyCodes}
        onSubmit={handleReportModalSubmit}
      />
    </>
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
  addCardFab: {
    position: 'absolute',
    right: 20,
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: '#F98A21', // solid base under the gradient: cheap iOS shadow
    zIndex: 3,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
    maxWidth: '88%',
  },
  addCardFabGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 18,
    gap: 8,
    minHeight: 52,
  },
  addCardFabLabel: {
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
    color: '#FFFFFF',
  },
  cardsBlurSearchContainer: {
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
  cardListItem: {
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  listFooterLoading: {
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noDecksEmpty: {
    height: 200,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    marginHorizontal: 16,
    backgroundColor: 'transparent',
    flexDirection: 'column',
    gap: 10,
    marginTop: 150,
  },
});



