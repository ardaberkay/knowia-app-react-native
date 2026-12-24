import { useState, useEffect, useLayoutEffect, useRef, useCallback, memo, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator, Pressable, RefreshControl, Alert, Animated, Keyboard } from 'react-native';
import { Text, MAX_FONT_SIZE_MULTIPLIER } from '../../components/ui/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/theme';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { useAuth } from '../../contexts/AuthContext';
import { countChapterCards, moveChapterCards, deleteCard, getCardsByChapter, peekCardsByChapter, getCardDetail, filterCardsWhileSearching, normSearchText } from '../../services/CardService';
import { useTranslation } from 'react-i18next';
import FilterIcon from '../../components/modals/CardFilterIcon';
import SearchBar from '../../components/tools/SearchBar';
import CardDetailSheet from '../../components/layout/CardDetailView';
import { listChapters, distributeUnassignedEvenly, getDeckChaptersProgressRpc, peekDeckChaptersProgress } from '../../services/ChapterService';
import { addFavoriteCard, removeFavoriteCard } from '../../services/FavoriteService';
import { LinearGradient } from 'expo-linear-gradient';
import { DelayedSpinner, ListEmptyState } from '../../components/skeleton/DeckSkeleton';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import ChapterSelector from '../../components/modals/ChapterSelector';
import Reanimated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { triggerHaptic } from '../../lib/hapticManager';
import { useListBottomInset, useStableHeaderHeight } from '../../components/ui/TabBarInset';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { getCategoryColors, STATUS_COLORS, STATUS_GRADIENTS } from '../../theme/colors';
import HeroPullBackdrop from '../../components/layout/HeroPullBackdrop';
import CardListItem from '../../components/lists/CardList';
import { useFocusEffect } from '@react-navigation/native';
import { isSpeechAvailable, useSpeakText } from '../../lib/speech';

const AnimatedPressable = Reanimated.createAnimatedComponent(Pressable);

// One row: the shared card row. Default shallow memo; the screen passes
// stable callbacks, so a row re-renders only when its own state changes.
const MemoizedCardItem = memo(({
  card,
  status,
  isFavorite,
  isSpeaking,
  isSelected,
  editMode,
  onToggle,
  onPress,
  onToggleFavorite,
  onSpeak,
}) => (
  <View style={styles.cardRow}>
    <CardListItem
      question={card.question}
      answer={card.answer}
      status={status}
      isFavorite={isFavorite}
      isSpeaking={isSpeaking}
      onPress={() => onPress(card)}
      onToggleFavorite={() => onToggleFavorite(card.id)}
      onSpeak={onSpeak ? () => onSpeak(card) : undefined}
      selectionMode={editMode}
      isSelected={isSelected}
      onToggleSelect={() => onToggle(card.id)}
    />
  </View>
));

const cardKeyExtractor = (item) => item.id.toString();
const PAGE_SIZE = 50;
const NO_CARDS = [];

// Side padding of the cards list (in the list content, see the FlatList).
const LIST_SIDE_PADDING = 18;
// Hero in the deck's category colours, like the deck lists' hero: it floats
// over the list and collapses until the search row is pinned under the header.
const HERO_RADIUS = 36;
const HERO_GRADIENT_START = { x: 0, y: 0 };
const HERO_GRADIENT_END = { x: 1, y: 1 };
const HERO_ESTIMATED_HEIGHT = 340; // until measured
const PINNED_SEARCH_GAP = 8;
const MAX_PULL = 1000;

export default function ChapterCardsScreen({ route, navigation }) {
  const { chapter, deck } = route.params;
  const { colors } = useTheme();
  const { session } = useAuth();
  const userId = session?.user?.id;
  // Last seen first page and counts of this chapter (cache, no request): the
  // list shows at once; the current page from the server replaces it.
  const [peeked] = useState(() => ({
    cards: peekCardsByChapter(deck?.id, chapter?.id || null, userId),
    stats: peekDeckChaptersProgress(deck?.id, userId)?.get(chapter?.id || 'unassigned') || null,
  }));
  const [cards, setCards] = useState(() => peeked.cards || []);
  const [loading, setLoading] = useState(() => !peeked.cards);
  const [favoriteCards, setFavoriteCards] = useState(() => (peeked.cards || []).filter((c) => c.is_favorite).map((c) => c.id));
  const [search, setSearch] = useState('');
  // filter / sort menu next to the search bar: 'original' | 'az' | 'fav' | 'learned' | 'unlearned'
  const [cardSort, setCardSort] = useState('original');
  const listOptionsFor = (value) => ({
    filter: ['fav', 'learned', 'unlearned'].includes(value) ? value : null,
    sortBy: value === 'az' ? 'az' : 'original',
  });
  // the search & filter the cards on screen were loaded for (see filterCardsWhileSearching)
  const [cardsSearch, setCardsSearch] = useState('');
  const [cardsFilter, setCardsFilter] = useState(null);
  // Search runs on the server over the whole chapter (not just loaded pages).
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(id);
  }, [search]);
  const [cardStatusMap, setCardStatusMap] = useState(() => new Map((peeked.cards || []).map((c) => [c.id, c.status || 'new'])));
  const [chapterStats, setChapterStats] = useState(() => peeked.stats || { total: 0, learning: 0, learned: 0, new: 0 });
  const [selectedCard, setSelectedCard] = useState(null);
  // Detail sheet: selectedCard is its content, detailVisible opens / closes it.
  const [detailVisible, setDetailVisible] = useState(false);
  const [distLoading, setDistLoading] = useState(false);
  const [chapters, setChapters] = useState([]);
  const [editMode, setEditMode] = useState(false);
  // Selection supports both explicit picks (selectAllMode = false) and full
  // filtered-set selection with individual exclusions (selectAllMode = true),
  // so "Select All" covers unloaded 50-card pages as well.
  const [selectAllMode, setSelectAllMode] = useState(false);
  const [selectedCards, setSelectedCards] = useState(() => new Set());
  const [excludedCards, setExcludedCards] = useState(() => new Set());
  const selectionRef = useRef({ selectAll: false, selected: new Set(), excluded: new Set() });
  // Exact total matching rows when a server search or status/fav filter is active.
  const [filteredTotalCount, setFilteredTotalCount] = useState(null);
  const [showChapterModal, setShowChapterModal] = useState(false);
  const [moveLoading, setMoveLoading] = useState(false);

  const resetSelection = useCallback(() => {
    const emptySelected = new Set();
    const emptyExcluded = new Set();
    selectionRef.current = { selectAll: false, selected: emptySelected, excluded: emptyExcluded };
    setSelectAllMode(false);
    setSelectedCards(emptySelected);
    setExcludedCards(emptyExcluded);
  }, []);
  const { showSuccess, showError } = useSnackbarHelpers();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const listBottomInset = useListBottomInset();
  // Right on the first frame (the real height, remembered from DeckDetail).
  const headerHeight = useStableHeaderHeight();
  const heroTopSpace = headerHeight + 8;
  const isOwnerUser = Boolean(userId) && deck?.user_id === userId && !deck?.is_shared;

  const heroGradientColors = getCategoryColors(colors, deck?.categories?.sort_order);
  const scrollY = useRef(new Animated.Value(0)).current;
  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }),
    [scrollY]
  );
  const [heroSize, setHeroSize] = useState(null);
  const handleHeroLayout = useCallback((e) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setHeroSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
  }, []);
  const [searchRowY, setSearchRowY] = useState(null);
  const handleSearchRowLayout = useCallback((e) => {
    const { y } = e.nativeEvent.layout;
    setSearchRowY((prev) => (prev === y ? prev : y));
  }, []);
  const heroHeight = heroSize?.h ?? HERO_ESTIMATED_HEIGHT;
  const collapseDistance = searchRowY == null ? 1 : Math.max(1, searchRowY - (headerHeight + PINNED_SEARCH_GAP));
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
  const latestDetailFetchRef = useRef(null);
  const [progressMap, setProgressMap] = useState(new Map());
  const [pageNum, setPageNum] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [hasMoreCards, setHasMoreCards] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false); // two end-reached events in one frame load one page
  const shufflePressed = useSharedValue(0);

  const shuffleAnimatedStyle = useAnimatedStyle(() => {
    const springConfig = { mass: 0.6, damping: 12, stiffness: 300 };
    return {
      transform: [{ scale: withSpring(shufflePressed.value ? 0.92 : 1, springConfig) }],
      opacity: withSpring(shufflePressed.value ? 0.9 : 1, springConfig),
    };
  });


  useEffect(() => {
    // With a cached page on screen, refresh it quietly (no spinner).
    fetchChapterCards({ silent: Boolean(peeked.cards) });
    checkOwnerAndLoadChapters();
  }, [chapter.id, deck?.id, userId]);

  // New search → first page again (skip the initial empty value; the effect
  // above already loaded it). Reset selection so select-all never leaks across queries.
  const searchBootRef = useRef(true);
  useEffect(() => {
    if (searchBootRef.current) { searchBootRef.current = false; return; }
    resetSelection();
    // no full-screen loading: the list and the search bar (with the keyboard) stay
    fetchChapterCards({ silent: true });
  }, [debouncedSearch]);

  const sortBootRef = useRef(true);
  const prevFilterRef = useRef(null);
  useEffect(() => {
    if (sortBootRef.current) { sortBootRef.current = false; return; }
    const nextFilter = listOptionsFor(cardSort).filter;
    if (prevFilterRef.current !== nextFilter) {
      prevFilterRef.current = nextFilter;
      resetSelection();
    }
    fetchChapterCards({ silent: true });
  }, [cardSort]);

  // Chapters (for the hero number and the move sheet) and their counts.
  const checkOwnerAndLoadChapters = async () => {
    if (!userId || !deck) return;
    try {
      const [data, progress] = await Promise.all([
        listChapters(deck.id),
        getDeckChaptersProgressRpc(deck.id, userId),
      ]);
      setChapters(data);
      setProgressMap(progress);
    } catch {
      // noop
    }
  };

  useLayoutEffect(() => {
    // Ownership is known on the first render (session + deck params).
    navigation.setOptions({
      headerShown: true,
      headerTransparent: true,
      headerStyle: { backgroundColor: 'transparent' },
      headerShadowVisible: false,
      headerTintColor: '#FFFFFF',
      headerTitle: () => (
        <Animated.Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          style={[styles.headerTitle, { opacity: headerTitleOpacity }]}
        >
          {chapter?.name || t('chapterCards.noChapter', 'Atanmamış Kartlar')}
        </Animated.Text>
      ),
      headerLeft: undefined,
      headerRight: isOwnerUser ? () => (
        <TouchableOpacity
          onPress={() => {
            triggerHaptic('light');
            const nextEditMode = !editMode;
            setEditMode(nextEditMode);
            if (!nextEditMode) {
              resetSelection();
            }
          }}
          activeOpacity={0.7}
          hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
        >
          <PhosphorIcon
            icon={editMode ? ICONS.close : ICONS.edit}
            size={22}
            color="#FFFFFF"
          />
        </TouchableOpacity>
      ) : () => null,
    });
  }, [navigation, chapter?.id, chapter?.name, isOwnerUser, editMode, headerTitleOpacity, resetSelection, t]);

  // The server applies the search; until its answer comes, the cards on
  // screen are filtered locally so typing shows a result at once.
  const filteredCards = useMemo(() => filterCardsWhileSearching(cards, search, cardsSearch), [cards, search, cardsSearch]);

  // Each first-page load gets an id; a response (or a load-more) that belongs
  // to an older load is ignored, so pages of two loads never mix.
  const listRequestIdRef = useRef(0);
  const firstPageInFlightRef = useRef(false);

  const fetchChapterCards = async ({ silent = false } = {}) => {
    const requestId = ++listRequestIdRef.current;
    firstPageInFlightRef.current = true;
    try {
      if (!silent) setLoading(true);
      const chapterId = chapter?.id || null;
      const searchForRequest = debouncedSearch;
      const listOpts = listOptionsFor(cardSort);
      const hasServerFilter = Boolean(listOpts.filter || searchForRequest);
      const emptyStats = { total: 0, learning: 0, learned: 0, new: 0 };

      // Header counts come from the same RPC as Chapters / DeckDetail, so every
      // screen shows the same numbers. When search or filter is active, also
      // fetch the exact filtered total so "Select All" knows the real count.
      const [cardsData, stats, matchedCount] = await Promise.all([
        getCardsByChapter(deck.id, chapterId, 0, PAGE_SIZE, userId || null, searchForRequest || null, { ...listOpts, force: true }),
        userId
          ? getDeckChaptersProgressRpc(deck.id, userId, true).then((map) => map.get(chapterId || 'unassigned') || emptyStats)
          : Promise.resolve(emptyStats),
        hasServerFilter
          ? countChapterCards(deck.id, chapterId, { filter: listOpts.filter, searchQuery: searchForRequest || null })
          : Promise.resolve(null),
      ]);
      if (requestId !== listRequestIdRef.current) return;

      setChapterStats(stats);
      setFilteredTotalCount(hasServerFilter ? matchedCount : null);
      setCards(cardsData);
      setCardsSearch(searchForRequest);
      setCardsFilter(listOpts.filter);
      setPageNum(0);
      setHasMoreCards(cardsData.length >= PAGE_SIZE);

      // status and is_favorite come with the rows (list_cards RPC)
      setCardStatusMap(new Map(cardsData.map(c => [c.id, c.status || 'new'])));
      setFavoriteCards(cardsData.filter(c => c.is_favorite).map(c => c.id));
    } catch (error) {
      if (requestId !== listRequestIdRef.current) return;
      console.error('Error fetching chapter cards:', error);
      setCards([]);
      setCardStatusMap(new Map());
      setChapterStats({ total: 0, learning: 0, learned: 0, new: 0 });
      setFilteredTotalCount(null);
    } finally {
      if (requestId === listRequestIdRef.current) firstPageInFlightRef.current = false;
      setLoading(false);
    }
  };

  // Callbacks made in an earlier render (refresh, delete, the list's end)
  // call the current loaders through these refs: a stale one would reload
  // with the search / filter of that render.
  const fetchChapterCardsRef = useRef(fetchChapterCards);
  fetchChapterCardsRef.current = fetchChapterCards;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (userId && deck?.id) {
        const [data, progress] = await Promise.all([
          listChapters(deck.id, true),
          getDeckChaptersProgressRpc(deck.id, userId, true),
        ]);
        setChapters(data);
        setProgressMap(progress);
      }
      await fetchChapterCardsRef.current();
    } catch {
      // the list keeps what it had
    } finally {
      setRefreshing(false);
    }
  }, [deck?.id, userId]);

  const loadMoreChapterCards = async () => {
    if (!hasMoreCards || loadingMore || loading || loadingMoreRef.current) return;
    // a first page (often a silent search) is still loading: no next page yet
    if (firstPageInFlightRef.current) return;
    // A new search is on its way: don't load the next page of the old one
    // (that was the loader under the instantly filtered results).
    if (normSearchText(search) !== normSearchText(cardsSearch)) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const requestId = listRequestIdRef.current;
    try {
      const nextPage = pageNum + 1;
      const chapterId = chapter?.id || null;
      const cardsData = await getCardsByChapter(deck.id, chapterId, nextPage, PAGE_SIZE, userId || null, debouncedSearch || null, listOptionsFor(cardSort));
      if (requestId !== listRequestIdRef.current) return;
      if (cardsData.length === 0) {
        setHasMoreCards(false);
        return;
      }

      setCardStatusMap(prev => {
        const next = new Map(prev);
        cardsData.forEach(c => next.set(c.id, c.status || 'new'));
        return next;
      });
      const pageFavIds = cardsData.filter(c => c.is_favorite).map(c => c.id);
      setFavoriteCards(prev => [...new Set([...prev, ...pageFavIds])]);

      setCards(prev => {
        const have = new Set(prev.map(c => c.id));
        return [...prev, ...cardsData.filter(c => !have.has(c.id))];
      });
      setPageNum(nextPage);
      setHasMoreCards(cardsData.length >= PAGE_SIZE);
    } catch (e) {
      console.error('Error loading more chapter cards:', e);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  };
  const loadMoreRef = useRef(loadMoreChapterCards);
  loadMoreRef.current = loadMoreChapterCards;
  const handleEndReached = useCallback(() => loadMoreRef.current(), []);

  // ref: the toggle stays the same function, so rows don't all re-render
  const favoriteCardsRef = useRef(favoriteCards);
  favoriteCardsRef.current = favoriteCards;
  const favoriteIdSet = useMemo(() => new Set(favoriteCards), [favoriteCards]);
  const handleToggleFavoriteCard = useCallback(async (cardId) => {
    if (!userId) return;
    const wasFavorite = favoriteCardsRef.current.includes(cardId);
    setFavoriteCards(prev => wasFavorite ? prev.filter(id => id !== cardId) : [...prev, cardId]);
    try {
      wasFavorite ? await removeFavoriteCard(userId, cardId) : await addFavoriteCard(userId, cardId);
    } catch {
      setFavoriteCards(prev => wasFavorite ? [...prev, cardId] : prev.filter(id => id !== cardId));
    }
  }, [userId]);

  // Read-aloud of the question: one state for the whole list.
  const { speakingKey, speak: speakText, stop: stopSpeaking } = useSpeakText(deck?.id ?? null);
  const handleSpeakCard = useCallback((card) => {
    speakText(`list_${card.id}`, card.question, 'front');
  }, [speakText]);
  useFocusEffect(useCallback(() => () => stopSpeaking(), [stopSpeaking]));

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
            } catch {
              showError(t('cardDetail.deleteError', 'Kart silinirken bir hata oluştu.'));
              return;
            }
            // The row leaves the list in place (no reload back to the first
            // page); only the counts are fetched again.
            setDetailVisible(false);
            setCards((prev) => prev.filter((c) => c.id !== card.id));
            setFilteredTotalCount((prev) => (prev != null ? Math.max(0, prev - 1) : prev));
            if (selectionRef.current.selected.has(card.id)) {
              const nextSelected = new Set(selectionRef.current.selected);
              nextSelected.delete(card.id);
              selectionRef.current = { ...selectionRef.current, selected: nextSelected };
              setSelectedCards(nextSelected);
            }
            if (selectionRef.current.excluded.has(card.id)) {
              const nextExcluded = new Set(selectionRef.current.excluded);
              nextExcluded.delete(card.id);
              selectionRef.current = { ...selectionRef.current, excluded: nextExcluded };
              setExcludedCards(nextExcluded);
            }
            if (!userId || !deck?.id) return;
            try {
              const progress = await getDeckChaptersProgressRpc(deck.id, userId, true);
              setProgressMap(progress);
              setChapterStats(progress.get(chapter?.id || 'unassigned') || { total: 0, learning: 0, learned: 0, new: 0 });
            } catch {
              // the old counts stay until the next refresh
            }
          },
        },
      ]
    );
  }, [chapter?.id, deck?.id, showError, t, userId]);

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
    } catch {
      // keep lightweight data
    }
  }, []);

  const handleDistribute = async () => {
    if (!deck?.id) return;
    if (!chapters?.length) {
      showError(t('chapters.needChapters', 'Dağıtım için en az bir bölüm oluşturmalısın.'));
      return;
    }
    setDistLoading(true);
    try {
      await distributeUnassignedEvenly(deck.id, chapters.map(c => c.id), userId);
      showSuccess(t('chapters.distributed', 'Atanmamış kartlar bölümlere dağıtıldı.'));
      await fetchChapterCards();
    } catch (e) {
      console.error('Distribute error:', e?.message || e);
      showError(t('chapters.distributeError', 'Dağıtım yapılamadı.'));
    } finally {
      setDistLoading(false);
    }
  };

  const activeFilter = listOptionsFor(cardSort).filter;
  const hasServerFilter = Boolean(cardsFilter || cardsSearch);
  const isFilterSyncing = normSearchText(search) !== normSearchText(cardsSearch) || activeFilter !== cardsFilter;
  // Exact number of cards matching the current view (including unloaded pages).
  const matchingTotalCount = (() => {
    if (isFilterSyncing) return filteredCards.length;
    if (hasServerFilter) {
      if (filteredTotalCount != null) return Math.max(filteredTotalCount, filteredCards.length);
      return filteredCards.length;
    }
    if (!hasMoreCards) return filteredCards.length;
    return Math.max(chapterStats.total || 0, filteredCards.length);
  })();
  const matchingTotalRef = useRef(matchingTotalCount);
  matchingTotalRef.current = matchingTotalCount;

  const handleToggleCardSelection = useCallback((cardId) => {
    triggerHaptic('light');

    const current = selectionRef.current;
    if (current.selectAll) {
      const nextExcluded = new Set(current.excluded);
      if (nextExcluded.has(cardId)) {
        nextExcluded.delete(cardId);
      } else {
        nextExcluded.add(cardId);
      }
      // If the user unchecked every single matching card, leave select-all mode.
      if (matchingTotalRef.current > 0 && nextExcluded.size >= matchingTotalRef.current) {
        resetSelection();
        return;
      }
      selectionRef.current = { ...current, excluded: nextExcluded };
      setExcludedCards(nextExcluded);
      return;
    }

    const nextSelected = new Set(current.selected);
    if (nextSelected.has(cardId)) {
      nextSelected.delete(cardId);
    } else {
      nextSelected.add(cardId);
    }
    selectionRef.current = { ...current, selected: nextSelected };
    setSelectedCards(nextSelected);
  }, [resetSelection]);

  const selectedCount = selectAllMode
    ? Math.max(0, matchingTotalCount - excludedCards.size)
    : selectedCards.size;

  const allSelected = matchingTotalCount > 0 && (
    (selectAllMode && excludedCards.size === 0)
    || (!selectAllMode && selectedCards.size >= matchingTotalCount)
  );

  const handleSelectAll = () => {
    if (matchingTotalCount === 0 || isFilterSyncing) return;
    triggerHaptic('light');
    if (allSelected) {
      resetSelection();
    } else {
      const emptySelected = new Set();
      const emptyExcluded = new Set();
      selectionRef.current = { selectAll: true, selected: emptySelected, excluded: emptyExcluded };
      setSelectAllMode(true);
      setSelectedCards(emptySelected);
      setExcludedCards(emptyExcluded);
    }
  };

  const handleMoveToChapter = async (targetChapterId) => {
    // Modal içinden gelen callback eski render'a ait olsa bile
    // her zaman güncel seçimi ref'ten al.
    const { selectAll, selected, excluded } = selectionRef.current;
    const expectedCount = selectAll
      ? Math.max(0, matchingTotalRef.current - excluded.size)
      : selected.size;

    if (expectedCount === 0) {
      showError(
        t(
          'chapterCards.noCardsSelected',
          'Lütfen en az bir kart seçin.'
        )
      );
      return;
    }

    setMoveLoading(true);

    try {
      const movedCount = await moveChapterCards({
        deckId: deck.id,
        sourceChapterId: chapter?.id || null,
        targetChapterId: targetChapterId || null,
        selectAll,
        cardIds: selectAll ? [] : Array.from(selected),
        excludedIds: selectAll ? Array.from(excluded) : [],
        filter: cardsFilter,
        searchQuery: cardsSearch || null,
        userId,
      });

      const count = movedCount || expectedCount;
      showSuccess(
        targetChapterId
          ? t('chapterCards.cardsMoved', '{{count}} kart bölüme taşındı.', { count })
          : t('chapterCards.cardsMovedUnassigned', '{{count}} kart atanmamış kartlara taşındı.', { count })
      );

      // Başarılı taşıma sonrası temizle
      resetSelection();
      setEditMode(false);
      setShowChapterModal(false);

      await Promise.all([
        fetchChapterCards(),
        checkOwnerAndLoadChapters(),
      ]);
    } catch (e) {
      console.error('Move cards error:', e?.message || e);
      showError(t('chapterCards.moveError', 'Kartlar taşınamadı.'));
    } finally {
      setMoveLoading(false);
    }
  };


  const fetchAndSetCardDetailRef = useRef(fetchAndSetCardDetail);
  fetchAndSetCardDetailRef.current = fetchAndSetCardDetail;
  const handleCardPress = openDetail;

  const renderCardItem = useCallback(({ item: card }) => {
    return (
      <MemoizedCardItem
        card={card}
        status={cardStatusMap.get(card.id) || 'new'}
        isFavorite={favoriteIdSet.has(card.id)}
        isSpeaking={speakingKey === `list_${card.id}`}
        isSelected={selectAllMode ? !excludedCards.has(card.id) : selectedCards.has(card.id)}
        editMode={editMode}
        onToggle={handleToggleCardSelection}
        onPress={handleCardPress}
        onToggleFavorite={handleToggleFavoriteCard}
        onSpeak={isSpeechAvailable ? handleSpeakCard : undefined}
      />
    );
  }, [cardStatusMap, favoriteIdSet, speakingKey, selectAllMode, excludedCards, selectedCards, editMode, handleToggleCardSelection, handleCardPress, handleToggleFavoriteCard, handleSpeakCard]);

  const handleConfirmDistribute = () => {
    if (!chapters?.length) {
      showError(t('chapters.needChapters', 'Dağıtım için en az bir bölüm oluşturmalısın.'));
      return;
    }
    Alert.alert(
      t('chapters.distributeTitle', 'Bölümlere dağıt'),
      t('chapters.distributeConfirm', { count: chapters.length, defaultValue: 'Atanmamış kartlar {{count}} bölüme eşit olarak dağıtılacak. Devam edilsin mi?' }),
      [
        { text: t('common.cancel', 'İptal'), style: 'cancel' },
        { text: t('chapters.distributeAction', 'Dağıt'), onPress: handleDistribute },
      ],
      { cancelable: true }
    );
  };

  const isUnassigned = !chapter?.id;
  const chapterName = chapter?.name || t('chapterCards.noChapter', 'Atanmamış Kartlar');
  const chapterNumber = chapter?.id ? (chapters.find((c) => c.id === chapter.id)?.ordinal ?? null) : null;
  const pct = chapterStats.total > 0 ? Math.round((chapterStats.learned / chapterStats.total) * 100) : 0;
  const showDistribute = isUnassigned && !editMode && isOwnerUser && cards.length > 0;
  const bottomBarSpace = editMode || showDistribute ? 76 : 0;

  // Floats over the list (see the collapse values above); only the search
  // row and the filter take touches.
  const heroHeader = (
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
        style={[styles.heroGradient, { paddingTop: heroTopSpace }]}
      >
        <Animated.View pointerEvents="none" style={{ opacity: heroContentOpacity }}>
          <View style={styles.heroTitleRow}>
            <View style={styles.heroSquare}>
              {chapterNumber != null ? (
                <Text style={styles.heroSquareText}>{chapterNumber}</Text>
              ) : (
                <PhosphorIcon icon={isUnassigned ? ICONS.unassigned : ICONS.chapter} size={20} color="#fff" />
              )}
            </View>
            <View style={styles.heroTitleText}>
              <Text style={styles.heroTitle} numberOfLines={1}>{chapterName}</Text>
              {deck?.name ? <Text style={styles.heroSubtitle} numberOfLines={1}>{deck.name}</Text> : null}
            </View>
          </View>

          {/* Same bar + numbers as DeckDetail, on the hero */}
          <View style={styles.heroProgressRow}>
            <Text style={styles.heroPercent}>{t('deckDetail.percent', { pct, defaultValue: '%{{pct}}' })}</Text>
            <Text style={styles.heroPercentLabel}>{t('deckDetail.learned', 'Öğrenildi')}</Text>
          </View>
          <View style={[styles.heroTrack, chapterStats.total > 0 && styles.heroTrackFilled]}>
            {chapterStats.total > 0
              ? ['learned', 'learning', 'new'].filter((k) => chapterStats[k] > 0).map((k) => (
                <LinearGradient key={k} colors={STATUS_GRADIENTS[k]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.heroSegment, { flex: chapterStats[k] }]} />
              ))
              : null}
          </View>
          <View style={styles.heroStats}>
            {[
              // Label icons = the status icons on the card rows below, in the bar's colours.
              { key: 'total', label: t('deckDetail.cards', 'Kart'), icon: ICONS.stack, color: 'rgba(255,255,255,0.9)' },
              { key: 'learned', label: t('deckDetail.learned', 'Öğrenildi'), icon: ICONS.learned, color: STATUS_COLORS.learned },
              { key: 'learning', label: t('deckDetail.learning', 'Öğreniliyor'), icon: ICONS.fire, color: STATUS_COLORS.learning },
              { key: 'new', label: t('deckDetail.new', 'Yeni'), icon: ICONS.statusNew, color: STATUS_COLORS.new },
            ].map((s, i) => (
              <View key={s.key} style={[styles.heroStat, i > 0 && styles.heroStatDivider]}>
                <Text style={styles.heroStatValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{chapterStats[s.key] || 0}</Text>
                <View style={styles.heroStatLabelRow}>
                  <PhosphorIcon icon={s.icon} size={12} color={s.color} />
                  <Text style={styles.heroStatLabel} numberOfLines={1}>{s.label}</Text>
                </View>
              </View>
            ))}
          </View>
        </Animated.View>

        <View pointerEvents="box-none" style={styles.searchRow} onLayout={handleSearchRowLayout}>
          <SearchBar
            value={search}
            onChangeText={setSearch}
            placeholder={t('chapterCards.searchPlaceholder', 'Kartlarda ara...')}
            style={styles.searchBar}
            variant="light"
          />
          <FilterIcon value={cardSort} onChange={setCardSort} variant="light" />
        </View>
      </LinearGradient>
    </Animated.View>
  );

  // The list's props are kept stable, so the list (a pure component) skips
  // the screen's renders that don't touch it (detail sheet, edit bar, move sheet).
  const listData = loading ? NO_CARDS : filteredCards;
  const contentContainerStyle = useMemo(() => ({
    paddingHorizontal: LIST_SIDE_PADDING,
    paddingTop: heroHeight + 16,
    paddingBottom: listBottomInset + bottomBarSpace,
    flexGrow: 1,
  }), [bottomBarSpace, heroHeight, listBottomInset]);
  const refreshControl = useMemo(() => (
    // The hero starts under the status bar; keep the spinner below it.
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FFFFFF" progressViewOffset={insets.top} />
  ), [insets.top, onRefresh, refreshing]);
  const hasSearch = search.trim().length > 0;
  const listEmpty = useMemo(() => (loading ? (
    <DelayedSpinner style={styles.listSpinner} />
  ) : (
    <ListEmptyState
      icon={ICONS.stack}
      style={styles.emptyState}
      text={hasSearch
        ? t('chapterCards.noResults', 'Aramana uyan kart yok.')
        : t('chapterCards.noCardsDesc', 'Bu bölümde henüz kart oluşturulmamış.')}
    />
  )), [hasSearch, loading, t]);
  const listFooter = useMemo(() => (loadingMore ? (
    <View style={styles.listFooterLoading}>
      <ActivityIndicator size="small" color={colors.text} />
    </View>
  ) : null), [colors.text, loadingMore]);

  return (
    <View style={[styles.bgGradient, { backgroundColor: colors.background }]}>
      {/* Behind the list: stretches the hero's top row when pulling to refresh. */}
      <HeroPullBackdrop
        scrollY={scrollY}
        heroSize={heroSize}
        colors={heroGradientColors}
        start={HERO_GRADIENT_START}
        end={HERO_GRADIENT_END}
      />

      <Animated.FlatList
        data={listData}
        renderItem={renderCardItem}
        keyExtractor={cardKeyExtractor}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onScrollBeginDrag={Keyboard.dismiss}
        contentContainerStyle={contentContainerStyle}
        refreshControl={refreshControl}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={listFooter}
        removeClippedSubviews={true}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={11}
      />

      {heroHeader}

      {/* Edit mode: select all · n selected · Taşı, near the thumb */}
      {editMode ? (
        <View style={[styles.editBar, { backgroundColor: colors.cardBackground, bottom: insets.bottom + 16 }]}>
          <TouchableOpacity onPress={handleSelectAll} style={styles.editSelectAll} activeOpacity={0.7}>
            <View
              style={[
                styles.selectAllBox,
                { borderColor: colors.buttonColor, backgroundColor: allSelected ? colors.buttonColor : 'transparent' },
              ]}
            >
              {allSelected ? <PhosphorIcon icon={ICONS.check} size={13} color="#FFFFFF" /> : null}
            </View>
            <Text style={[styles.editSelectAllText, { color: colors.text }]} numberOfLines={1}>
              {allSelected ? t('chapterCards.deselectAll', 'Tümünü Kaldır') : t('chapterCards.selectAll', 'Tümünü Seç')}
            </Text>
          </TouchableOpacity>
          <Text style={[styles.editCount, { color: colors.muted }]} numberOfLines={1}>
            {selectedCount} {t('chapterCards.selected', 'seçili')}
          </Text>
          <TouchableOpacity
            onPress={() => {
              triggerHaptic('light');
              requestAnimationFrame(() => setShowChapterModal(true));
            }}
            disabled={selectedCount === 0 || moveLoading}
            activeOpacity={0.8}
            style={[styles.editMove, selectedCount === 0 && { opacity: 0.4 }]}
          >
            <LinearGradient colors={['#F98A21', '#FF6B35']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.editMoveGradient}>
              {moveLoading ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
              <Text style={styles.editMoveText}>{t('chapterCards.move', 'Taşı')}</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Unassigned cards: spread over the chapters (asks first) */}
      {showDistribute ? (
        <AnimatedPressable
          style={[styles.fab, shuffleAnimatedStyle, { bottom: insets.bottom + 24 }]}
          disabled={distLoading}
          accessibilityRole="button"
          accessibilityLabel={t('chapters.distributeTitle', 'Bölümlere dağıt')}
          onPressIn={() => {
            if (!distLoading) shufflePressed.value = 1;
          }}
          onPressOut={() => {
            shufflePressed.value = 0;
          }}
          onPress={() => {
            triggerHaptic('light');
            requestAnimationFrame(handleConfirmDistribute);
          }}
        >
          <LinearGradient
            colors={['#F98A21', '#FF6B35']}
            locations={[0, 0.99]}
            style={styles.fabGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
          >
            {distLoading ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <PhosphorIcon icon={ICONS.shuffle} size={20} color="#FFFFFF" />
            )}
            <Text style={styles.fabLabel} numberOfLines={1}>{t('chapters.distributeTitle', 'Bölümlere dağıt')}</Text>
          </LinearGradient>
        </AnimatedPressable>
      ) : null}

      <ChapterSelector
        isVisible={showChapterModal}
        onClose={() => {
          // Keep the selection: it is cleared only after a successful move.
          setShowChapterModal(false);
        }}
        chapters={chapters}
        currentChapterId={chapter?.id ?? null}
        progressMap={progressMap}
        onSelectChapter={(chapterId) => {
          handleMoveToChapter(chapterId);
        }}
      />

      <CardDetailSheet
        card={selectedCard}
        deck={deck}
        visible={detailVisible}
        onDismiss={() => setDetailVisible(false)}
        isFavorite={Boolean(selectedCard && favoriteCards.includes(selectedCard.id))}
        onToggleFavorite={(card) => handleToggleFavoriteCard(card.id)}
        onEdit={isOwnerUser ? handleSheetEdit : undefined}
        onDelete={isOwnerUser ? handleSheetDelete : undefined}
        showCreatedAt={isOwnerUser}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bgGradient: {
    flex: 1,
  },
  listSpinner: {
    flex: 1,
    minHeight: 200,
  },
  emptyState: {
    flex: 1,
    minHeight: 240,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  cardRow: {
    marginBottom: 10,
  },
  listFooterLoading: {
    paddingVertical: 16,
    alignItems: 'center',
  },

  // Hero (floats over the list, collapses to the pinned search row)
  heroContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
  },
  heroGradient: {
    paddingHorizontal: 16,
    paddingBottom: 20,
    borderBottomLeftRadius: HERO_RADIUS,
    borderBottomRightRadius: HERO_RADIUS,
    overflow: 'hidden',
  },
  heroTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 8,
  },
  heroSquare: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroSquareText: {
    color: '#fff',
    fontSize: fontSizes.title3,
    fontFamily: fonts.bold,
  },
  heroTitleText: {
    flex: 1,
  },
  heroTitle: {
    ...typography.styles.title2,
    color: '#fff',
    fontFamily: fonts.bold,
  },
  heroSubtitle: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: fontSizes.subhead,
    fontFamily: fonts.medium,
    marginTop: 2,
  },
  heroProgressRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 18,
    marginBottom: 8,
  },
  heroPercent: {
    color: '#fff',
    fontSize: fontSizes.title3,
    fontFamily: fonts.bold,
  },
  heroPercentLabel: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: fontSizes.subhead,
    fontFamily: fonts.medium,
  },
  heroTrack: {
    flexDirection: 'row',
    height: 10,
    borderRadius: 5,
    gap: 3,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  // segments cover the whole track: no light track between them
  heroTrackFilled: { backgroundColor: 'transparent' },
  heroSegment: {
    borderRadius: 5,
  },
  heroStats: {
    flexDirection: 'row',
    marginTop: 12,
    paddingVertical: 8,
    borderRadius: 16,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(0,0,0,0.14)',
  },
  heroStat: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  heroStatDivider: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: 'rgba(255,255,255,0.3)',
  },
  heroStatValue: {
    color: '#fff',
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
  },
  heroStatLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 1,
  },
  heroStatLabel: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 16,
  },
  searchBar: {
    flex: 1,
  },
  headerTitle: {
    color: '#fff',
    fontFamily: fonts.semibold,
    fontSize: fontSizes.bodyLarge,
  },

  // Edit bar (bottom)
  editBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 60,
    paddingLeft: 14,
    paddingRight: 8,
    borderRadius: 26,
    borderCurve: 'continuous',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 6,
    zIndex: 3,
  },
  editSelectAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  selectAllBox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  editSelectAllText: {
    fontSize: fontSizes.subhead,
    fontFamily: fonts.semibold,
    flexShrink: 1,
  },
  editCount: {
    flex: 1,
    textAlign: 'center',
    fontSize: fontSizes.footnote,
    fontFamily: fonts.medium,
  },
  editMove: {
    borderRadius: 22,
    overflow: 'hidden',
  },
  editMoveGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 20,
  },
  editMoveText: {
    color: '#fff',
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
  },

  // "Bölümlere dağıt" pill, like DeckDetail's "Kart Ekle"
  fab: {
    position: 'absolute',
    right: 20,
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: '#F98A21',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
    zIndex: 3,
  },
  fabGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  fabLabel: {
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
    color: '#FFFFFF',
  },
});
