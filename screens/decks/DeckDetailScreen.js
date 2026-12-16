import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, Platform, Pressable, Animated, RefreshControl, Alert, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Image } from '../../components/ui/AppImage';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/theme';
import { typography, fontSizes, fonts, lineHeightFor } from '../../theme/typography';
import { LinearGradient } from 'expo-linear-gradient';
import { getDeckById, getDeckLanguages, deleteDeck, updateDeckShare, insertDeckStats, withKnowiaAuthor } from '../../services/DeckService';
import { getFavoriteDeckIds, addFavoriteDeck, removeFavoriteDeck, getFavoriteCardIds, addFavoriteCard, removeFavoriteCard } from '../../services/FavoriteService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { listChapters, getDeckChaptersProgressRpc } from '../../services/ChapterService';
import { getDeckProgressCounts, peekDeckProgressCounts, getCardDetail, deleteCard, isCardReportedByUser } from '../../services/CardService';
import * as BlockService from '../../services/BlockService';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import ReportModal from '../../components/modals/ReportModal';
import CardDetailSheet from '../../components/layout/CardDetailView';
import SharePosterPreview from '../../components/layout/ShareCardPoster';
import { isDeckShareable, isValidEntityId, shareDeckLink } from '../../lib/shareLinks';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { MenuView } from '@expo/ui/community/menu';
import { triggerHaptic } from '../../lib/hapticManager';
import { BottomSheetModal, BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import Reanimated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import HeroPullBackdrop from '../../components/layout/HeroPullBackdrop';
import { useListBottomInset, useStableHeaderHeight } from '../../components/ui/TabBarInset';
import { getCategoryDecorIcon, ICONS } from '../../theme/icons';
import { menuIcon } from '../../theme/menuIcons';
import { STATUS_COLORS, STATUS_GRADIENTS, CARD_CORNER_LIGHT, CATEGORY_DECOR_COLOR } from '../../theme/colors';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import SwipeTutorialOverlay from '../../components/layout/SwipeTutorialOverlay';
import { ChapterRow, ChapterSheetHeader } from '../../components/modals/ChapterSelector';
import { prefetchSwipeStart } from '../../services/SwipeStartLoader';
import { isDeckInWidget, peekWidgetDecks, setDeckInWidget, subscribeWidgetChanges, WIDGET_MAX_DECKS } from '../../services/WidgetService';

// First-run guide of the deck page: one for the deck's owner, one for decks
// made by others. Each is shown once (its own flag).
// v2: the page was redesigned and got the games, so the guide shows once more.
const DECK_TUTORIAL_KEYS = {
  owner: 'knowia_seen_deck_tutorial_owner_v2',
  visitor: 'knowia_seen_deck_tutorial_visitor_v2',
};
// Targets inside the scroll view: scrolled into view before they are framed.
const DECK_TUTORIAL_SCROLL_TARGETS = new Set(['start', 'modes', 'cards', 'chapters']);
const measureNodeInWindow = (node) => new Promise((resolve) => {
  if (!node?.measureInWindow) { resolve(null); return; }
  node.measureInWindow((x, y, width, height) => resolve(
    [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0 ? { x, y, width, height } : null,
  ));
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Hero gradient direction (colours come from the deck's category).
const HERO_GRADIENT_START = { x: 0, y: 0 };
const HERO_GRADIENT_END = { x: 1, y: 1 };
// Category watermark size in the hero.
const HERO_ICON_SIZE = 200;
// Hero bottom corners, same as Home's and the deck lists' heroes.
const HERO_RADIUS = 36;
const SIDE_PADDING = 16;
// Study modes on this page. Picking one opens the chapter sheet; picking a
// chapter starts it. Test and listen are practice only (no progress).
const STUDY_MODES = { swipe: 'swipe', quiz: 'quiz', match: 'match' };
// The swipe screen's chapter param: "Tüm kartlar" (id 'action') is no chapter.
const swipeChapterParam = (chapter) => (chapter?.id === 'action' ? undefined : chapter);
// A mode picked in the chapter sheet starts when the sheet reports it has
// closed. If that report never comes, it starts after this long anyway.
const PENDING_START_FALLBACK_MS = 400;
// Both games need at least 4 cards (a question has 3 wrong answers from other cards).
const GAME_MIN_CARDS = 4;
// A deck can be shared with the community only from this many cards on.
// The database checks the same limit (decks trigger enforce_min_cards_to_share).
const SHARE_MIN_CARDS = 10;
// Status colours (learned / learning / new) are shared: theme/colors.js.
const PROGRESS_COLORS = STATUS_COLORS;
const PROGRESS_GRADIENTS = STATUS_GRADIENTS;

// iOS 26: the first time the stack's navigation bar reveals (leaving MainTabs'
// hidden bar), UIKit can initialize the top scroll-edge effect after
// willMoveToParentViewController ran. Track whether we already re-applied
// top:'hidden' once in this session so subsequent visits need no extra pass.
let iosFirstScrollEdgeApplied = false;

const AnimatedPressable = Reanimated.createAnimatedComponent(Pressable);

/** Çıkış animasyonunda opacity/transform sabitlenir; bileşen tipi değişmez (ScrollView remount flash'ı önlenir) */
function EntranceBlock({ anim, style, children, scaleFrom, translateYFrom = 0, opacityOnly = false }) {
  const isFocused = useIsFocused();
  // Made once: new interpolations on every render would rebuild the native
  // animation nodes each time the page re-renders (data loads, sheets).
  const transform = useMemo(() => {
    if (opacityOnly) return null;
    const list = [];
    if (scaleFrom != null) {
      list.push({ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [scaleFrom, 1] }) });
    }
    if (translateYFrom) {
      list.push({ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [translateYFrom, 0] }) });
    }
    return list.length > 0 ? list : null;
  }, [anim, opacityOnly, scaleFrom, translateYFrom]);

  if (!isFocused) {
    return (
      <Animated.View style={[style, { opacity: 1 }]}>
        {children}
      </Animated.View>
    );
  }

  const animatedStyle = transform ? { opacity: anim, transform } : { opacity: anim };
  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}

export default function DeckDetailScreen({ route, navigation }) {
  const { colors } = useTheme();
  const { session } = useAuth();
  const { t } = useTranslation();
  const { showError } = useSnackbarHelpers();
  const userId = session?.user?.id || null;

  const paramDeck = route.params?.deck || null;
  const paramId = route.params?.id || null;
  const paramCardId = route.params?.card || null;
  const paramLinkKey = route.params?.linkKey || null;

  const [loadedDeck, setLoadedDeck] = useState(null);
  const resolvedDeck = paramDeck || (loadedDeck && paramId && String(loadedDeck.id) === String(paramId) ? loadedDeck : null);

  const exitUnavailable = useCallback(() => {
    showError(t('share.deckUnavailable', 'Bu deste artık mevcut değil veya erişilemiyor.'));
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('MainTabs', { screen: 'Home' });
    }
  }, [navigation, showError, t]);

  useEffect(() => {
    if (paramDeck) return undefined;
    if (!paramId || !isValidEntityId(paramId)) {
      exitUnavailable();
      return undefined;
    }

    let cancelled = false;
    (async () => {
      try {
        const [fetchedDeck, blockedHidden] = await Promise.all([
          getDeckById(paramId),
          userId ? BlockService.getCachedBlockedAndHidden(userId) : Promise.resolve([new Set(), new Set()]),
        ]);
        if (cancelled) return;
        const [blockedIds, hiddenIds] = blockedHidden;
        const isOwner = Boolean(userId && fetchedDeck?.user_id === userId);
        const hiddenByUser = Boolean(fetchedDeck && hiddenIds.has(fetchedDeck.id));
        const blockedOwner = Boolean(
          fetchedDeck && !fetchedDeck.is_admin_created && fetchedDeck.user_id && blockedIds.has(fetchedDeck.user_id)
        );
        if (!fetchedDeck || (!isOwner && (!isDeckShareable(fetchedDeck) || hiddenByUser || blockedOwner))) {
          exitUnavailable();
          return;
        }
        setLoadedDeck(fetchedDeck);
      } catch {
        if (!cancelled) exitUnavailable();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [paramDeck, paramId, paramLinkKey, userId, exitUnavailable]);

  if (!resolvedDeck) {
    return (
      <SafeAreaView style={[styles.container, styles.loaderContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.buttonColor} />
      </SafeAreaView>
    );
  }

  return (
    <DeckDetailContent
      key={String(resolvedDeck.id)}
      initialDeck={resolvedDeck}
      initialCardId={paramCardId}
      linkKey={paramLinkKey}
      navigation={navigation}
      routeKey={route.key}
      editedCard={route.params?.editedCard}
    />
  );
}

function DeckDetailContent({ initialDeck, initialCardId, linkKey, navigation, routeKey, editedCard }) {

  const insets = useSafeAreaInsets();
  // Also records the real header height for the next screens (swipe etc.).
  const headerHeight = useStableHeaderHeight();
  const listBottomInset = useListBottomInset();
  // Official decks show Knowia as the author from the first frame.
  const [deck, setDeck] = useState(() => withKnowiaAuthor(initialDeck));
  const { colors } = useTheme();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const isFocused = useIsFocused();
  // Favori durumunu route.params'dan al (eğer varsa), yoksa false
  const [isFavorite, setIsFavorite] = useState(deck?.is_favorite || false);
  // Last known totals (cache, no request) show on the first frame; without
  // them the numbers show "–" until the server answers, never a false 0.
  // Or the counts the list row already had ("Çalıştığım Desteler" rows carry
  // learned + learning), handed over with the deck.
  const [peekedStats] = useState(() => {
    const cached = deck?.id ? peekDeckProgressCounts(userId, deck.id) : null;
    if (cached) return cached;
    const p = deck?.deckProgress;
    if (p && p.learning != null) {
      return { total: p.total, learned: p.learned, learning: p.learning, new: Math.max(p.total - p.learned - p.learning, 0) };
    }
    return null;
  });
  const [progressLoading, setProgressLoading] = useState(!peekedStats);
  const [deckStats, setDeckStats] = useState(peekedStats || { total: deck?.card_count || 0, learned: 0, learning: 0, new: 0 });
  const statText = (value) => (progressLoading ? '–' : value);
  // Header kebab menu actions, read through a ref from the setOptions closure.
  const moreMenuActionsRef = useRef({});
  // The creator chip's size, so the native menu trigger laid over it matches.
  const [creatorChipSize, setCreatorChipSize] = useState({ width: 0, height: 0 });
  const onCreatorChipLayout = useCallback((e) => {
    const { width, height } = e.nativeEvent.layout;
    setCreatorChipSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [reportModalType, setReportModalType] = useState('user');
  const [reportModalTargetId, setReportModalTargetId] = useState(null);
  const [reportModalAlreadyCodes, setReportModalAlreadyCodes] = useState([]);
  const chaptersFetchedRef = useRef(false);
  /** Aynı anda birden fazla fetchChapters; eski cevap state'i güncellemesin */
  const chaptersFetchGenRef = useRef(0);
  /** Ekran unmount olduysa (stack'ten çıkıldıysa) setState yapılmasın */
  const deckDetailMountedRef = useRef(true);
  /** Blur sonrası (pop animasyonu dahil) async cevaplar state güncellemesin */
  const detailScreenActiveRef = useRef(true);

  const canApplyDetailState = useCallback(
    () => deckDetailMountedRef.current && detailScreenActiveRef.current,
    []
  );

  useEffect(() => {
    deckDetailMountedRef.current = true;
    return () => {
      deckDetailMountedRef.current = false;
    };
  }, []);

  // Session'dan user ID'yi al (eğer varsa)
  const initialUserId = session?.user?.id || null;
  const [currentUserId, setCurrentUserId] = useState(initialUserId);
  const [isShared, setIsShared] = useState(deck?.is_shared || false);
  // Known at once when the widget's decks were read before (no badge pop-in).
  const [inWidget, setInWidget] = useState(() => !!peekWidgetDecks(initialUserId)?.some((d) => d.id === deck?.id));
  const [shareLoading, setShareLoading] = useState(false);
  const [categoryInfo, setCategoryInfo] = useState(deck?.categories || null);
  const { t } = useTranslation();
  const { showSuccess, showError } = useSnackbarHelpers();
  const [chapters, setChapters] = useState([]);
  const [chapterProgressMap, setChapterProgressMap] = useState(new Map());
  const [decksLanguages, setDecksLanguages] = useState([]);
  // "Tüm kartlar": the whole deck, all chapters mixed
  const ACTION_CHAPTER = { id: 'action', name: 'Tüm kartlar', ordinal: null };
  const [selectedChapter, setSelectedChapter] = useState(null);
  const [chapterSheetVisible, setChapterSheetVisible] = useState(false);
  const chapterProgressLoadedRef = useRef(false);
  const chapterProgressJobRef = useRef(0);
  /** Aynı anda iki fetch (prefetch + sheet açılışı) çakışmasın */
  const chapterProgressPromiseRef = useRef(null);
  /** onRefresh gibi üstte tanımlı callback'ler güncel fetchChapterProgress'e erişsin */
  const fetchChapterProgressRef = useRef(async () => { });
  const chapterSheetModalRef = useRef(null);
  // A chapter picked in the sheet ({ mode, chapter }). Its mode starts once the
  // sheet has closed (onChange(-1)), not while it closes: starting both at once
  // ran the sheet's closing and the next screen's push together, and the sheet
  // was sometimes still over the swipe screen while its cards came in.
  const pendingStartRef = useRef(null);
  const pendingStartTimerRef = useRef(null);
  const startModeRef = useRef(null);
  // Study mode the chapter sheet was opened for; picking a chapter starts it.
  const [sheetMode, setSheetMode] = useState(STUDY_MODES.swipe);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  // Collapsed it shows one line; 40+ characters usually need more (guess until measured)
  const [descriptionNeedsExpand, setDescriptionNeedsExpand] = useState(deck?.description?.length > 40);
  const descriptionLayoutDone = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const { height: screenHeight } = useWindowDimensions();

  // Animation values for entrance effects (Android: giriş animasyonu kapalı — çıkışta opacity flash riski)
  const entranceStart = Platform.OS === 'android' ? 1 : 0;
  const heroAnim = useRef(new Animated.Value(entranceStart)).current;
  const statsAnim = useRef(new Animated.Value(entranceStart)).current;
  const cardsAnim = useRef(new Animated.Value(entranceStart)).current;

  // Pull-to-refresh backdrop (see HeroPullBackdrop): measured hero size + a
  // native scroll offset. On iOS, keep it unmounted until the push transition
  // finishes so Animated.ScrollView stays subviews[0] while react-native-screens
  // binds scrollEdgeEffects: { top: 'hidden' }.
  const [heroSize, setHeroSize] = useState(null);
  const [backdropReady, setBackdropReady] = useState(Platform.OS !== 'ios');
  const onHeroLayout = useCallback((e) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setHeroSize((prev) => (prev && Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5 ? prev : { w, h }));
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'ios') return undefined;
    let cancelled = false;
    let raf1 = null;
    let raf2 = null;
    let fallbackTimer = null;
    let applied = false;

    const finalizeScrollEdge = () => {
      if (cancelled || applied) return;
      applied = true;
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (!iosFirstScrollEdgeApplied) {
        // Re-trigger RNSScreen's topScrollEdgeEffect prop diff once the nav bar
        // is visible and laid out, while Animated.ScrollView is still subviews[0].
        navigation.setOptions({
          scrollEdgeEffects: { top: 'automatic', bottom: 'automatic', left: 'automatic', right: 'automatic' },
        });
        raf1 = requestAnimationFrame(() => {
          if (cancelled) return;
          iosFirstScrollEdgeApplied = true;
          navigation.setOptions({
            scrollEdgeEffects: { top: 'hidden', bottom: 'automatic', left: 'automatic', right: 'automatic' },
          });
          raf2 = requestAnimationFrame(() => {
            if (!cancelled) setBackdropReady(true);
          });
        });
      } else {
        setBackdropReady(true);
      }
    };

    const unsub = navigation.addListener('transitionEnd', (e) => {
      if (!e.data?.closing) finalizeScrollEdge();
    });
    fallbackTimer = setTimeout(finalizeScrollEdge, 400);

    return () => {
      cancelled = true;
      unsub();
      if (raf1 != null) cancelAnimationFrame(raf1);
      if (raf2 != null) cancelAnimationFrame(raf2);
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, [navigation]);
  const scrollY = useRef(new Animated.Value(0)).current;
  const scrollViewRef = useRef(null);
  const scrollOffsetRef = useRef(0); // JS copy of the offset (tutorial scrolls targets into view)
  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
      useNativeDriver: true,
      listener: (e) => { scrollOffsetRef.current = e.nativeEvent.contentOffset.y; },
    }),
    [scrollY]
  );
  // Deck tutorial: root + target views it frames
  const tutorialRootRef = useRef(null);
  const tutorialFabRef = useRef(null);
  const tutorialModesRef = useRef(null);
  const tutorialStartRef = useRef(null);
  const tutorialCardsRef = useRef(null);
  const tutorialChaptersRef = useRef(null);
  const [deckTutorial, setDeckTutorial] = useState(null); // 'owner' | 'visitor' | null
  const [deckTutorialStep, setDeckTutorialStep] = useState(0);
  const [deckTutorialLayouts, setDeckTutorialLayouts] = useState({});
  const deckTutorialStepRef = useRef(0);
  const deckTutorialCheckedRef = useRef(false);
  const deckTutorialBusyRef = useRef(false);
  const addCardFabPressed = useSharedValue(0);

  // Deep-linked card sheet (`https://www.knowia.online/deck/:id?card=:cardId`)
  const [sharedCard, setSharedCard] = useState(null);
  const [sharedCardVisible, setSharedCardVisible] = useState(false);
  const [sharedCardFavorite, setSharedCardFavorite] = useState(false);
  const handledCardLinkRef = useRef(null);
  // Deck visual poster preview modal
  const [deckPosterVisible, setDeckPosterVisible] = useState(false);

  useFocusEffect(
    useCallback(() => {
      detailScreenActiveRef.current = true;
      return () => {
        detailScreenActiveRef.current = false;
      };
    }, [])
  );

  useEffect(() => {
    const lockExitUi = () => {
      detailScreenActiveRef.current = false;
      chapterProgressJobRef.current += 1;
      chaptersFetchGenRef.current += 1;
      heroAnim.setValue(1);
      statsAnim.setValue(1);
      cardsAnim.setValue(1);
      chapterSheetModalRef.current?.dismiss();
      setSharedCardVisible(false);
      setDeckPosterVisible(false);
    };
    const beforeRemoveSub = navigation.addListener('beforeRemove', lockExitUi);
    const blurSub = navigation.addListener('blur', lockExitUi);
    return () => {
      beforeRemoveSub();
      blurSub();
    };
  }, [navigation, heroAnim, statsAnim, cardsAnim]);

  const addCardFabAnimatedStyle = useAnimatedStyle(() => {
    const springConfig = { mass: 0.5, damping: 30, stiffness: 400 };
    return {
      transform: [{ scale: withSpring(addCardFabPressed.value ? 0.92 : 1, springConfig) }],
      opacity: withSpring(addCardFabPressed.value ? 0.85 : 1, springConfig),
    };
  });

  useEffect(() => {
    const loadDecksLanguages = async () => {
      try {
        const ids = await getDeckLanguages(deck.id);
        if (!canApplyDetailState()) return;
        setDecksLanguages(ids);
      } catch (e) {
        console.error('Deste dilleri yüklenemedi:', e);
      }
    };
    loadDecksLanguages();
  }, [deck.id, canApplyDetailState]);

  useEffect(() => {
    if (Platform.OS === 'android') return;
    Animated.stagger(120, [
      Animated.spring(heroAnim, {
        toValue: 1,
        tension: 50,
        friction: 8,
        useNativeDriver: true,
      }),
      Animated.spring(statsAnim, {
        toValue: 1,
        tension: 50,
        friction: 8,
        useNativeDriver: true,
      }),
      Animated.spring(cardsAnim, {
        toValue: 1,
        tension: 50,
        friction: 8,
        useNativeDriver: true,
      }),
    ]).start();
  }, [heroAnim, statsAnim, cardsAnim]);

  const fetchProgressFromAPI = async (showLoading = true, forceRefresh = false) => {
    if (!canApplyDetailState()) return;
    if (showLoading) {
      setProgressLoading(true);
    }
    try {
      const stats = await getDeckProgressCounts(userId, deck.id, forceRefresh);
      if (!canApplyDetailState()) {
        if (showLoading) setProgressLoading(false);
        return;
      }

      setDeckStats(stats);

      if (showLoading) {
        setProgressLoading(false);
      }
    } catch (e) {
      if (!canApplyDetailState()) {
        if (showLoading) setProgressLoading(false);
        return;
      }
      console.error('Progress fetch error:', e);
      if (showLoading) {
        setProgressLoading(false);
      }
    }
  };

  // Favori durumunu route.params'dan güncelle (eğer deck.is_favorite varsa)
  useEffect(() => {
    if (deck?.is_favorite !== undefined) {
      setIsFavorite(deck.is_favorite);
    } else if (deck?.id && session?.user?.id) {
      const fetchFavoriteStatus = async () => {
        try {
          const favIds = await getFavoriteDeckIds(session.user.id);
          if (!canApplyDetailState()) return;
          setIsFavorite(favIds.includes(deck.id));
        } catch {
          if (!canApplyDetailState()) return;
          setIsFavorite(false);
        }
      };
      fetchFavoriteStatus();
    }
  }, [deck?.is_favorite, deck?.id, session?.user?.id]);

  // Deck totals: the cached ones (getDeckProgressCounts keeps them in RAM and on
  // disk) are already on screen and refresh silently; without them the numbers
  // show "–" until the server answers.
  useEffect(() => {
    if (deck?.id) fetchProgressFromAPI(!peekedStats);
  }, [deck?.id, session?.user?.id]);

  // Sayfa focus olduğunda progress ve deck verisini güncelle (useFocusEffect + isActive:
  // geri tuşuyla çıkış sırasında tamamlanan API cevapları setState / params mutasyonu yapmasın;
  // ara ara DeckDetail'in bir anlığına yeniden görünmesine yol açabiliyordu.)
  useFocusEffect(
    useCallback(() => {
      let isActive = true;

      const run = async () => {
        // the totals, the deck and the favourite state are independent: all at once
        fetchProgressFromAPI(false);
        try {
          const [freshDeck, favIds] = await Promise.all([
            getDeckById(deck.id),
            userId ? getFavoriteDeckIds(userId) : Promise.resolve([]),
          ]);
          if (!isActive || !canApplyDetailState()) return;
          const isFav = userId ? favIds.includes(deck.id) : false;
          if (freshDeck) {
            freshDeck.is_favorite = isFav;
            setDeck(withKnowiaAuthor(freshDeck));
            setCategoryInfo(freshDeck.categories);
            setIsShared(freshDeck.is_shared || false);
          }
          setIsFavorite(isFav);
        } catch (e) {
          console.error('Deck verisi güncellenemedi:', e);
        }
      };

      run();
      return () => {
        isActive = false;
      };
    }, [deck.id, userId, canApplyDetailState])
  );

  const onRefresh = useCallback(async () => {
    if (!deck?.id) return;
    setRefreshing(true);
    try {
      const uid = userId;

      // 1. ADIM: Sadece temel bilgileri çek (Hafif istekler)
      const [deckData, favDeckIds] = await Promise.all([
        getDeckById(deck.id, true),
        uid ? getFavoriteDeckIds(uid, true) : Promise.resolve([]),
      ]);

      if (deckData) {
        if (canApplyDetailState()) {
          setDeck(withKnowiaAuthor(deckData));
          setCategoryInfo(deckData.categories);
          setIsShared(deckData.is_shared || false);
          setIsFavorite(uid ? favDeckIds.includes(deck.id) : false);
        }
      }

      // 2. ADIM: İstatistikleri (Toplam, Learned, Learning) güncelle
      // Bu fonksiyon getDeckProgressCounts'u çağırır ve hafiftir.
      await fetchProgressFromAPI(false, true);

      // 3. ADIM: Bölüm progress özetini tazele (sheet + seçili bölüm %)
      if (uid && chapters.length > 0) {
        await fetchChapterProgressRef.current(true);
      }

    } catch (e) {
      console.error('DeckDetail refresh error:', e);
    } finally {
      if (canApplyDetailState()) {
        setRefreshing(false);
      }
    }
  }, [deck?.id, userId, chapters.length, canApplyDetailState]);

  // Session değiştiğinde kontrol et (AuthContext'ten gelen session)
  useEffect(() => {
    const userId = session?.user?.id || null;
    setCurrentUserId(userId);
  }, [session]);


  // Son seçilen chapter'ı AsyncStorage'dan yükle
  const loadLastSelectedChapter = async (availableChapters) => {
    try {
      const storageKey = `last_selected_chapter_${deck.id}`;
      const savedChapterId = await AsyncStorage.getItem(storageKey);
      if (!canApplyDetailState()) return;

      if (savedChapterId) {
        // Eğer "action" seçiliyse
        if (savedChapterId === 'action') {
          if (!canApplyDetailState()) return;
          setSelectedChapter(ACTION_CHAPTER);
          return;
        }

        // Kaydedilmiş chapter'ı bul
        const savedChapter = availableChapters.find(ch => ch.id === savedChapterId);
        if (savedChapter) {
          if (!canApplyDetailState()) return;
          setSelectedChapter(savedChapter);
          return;
        }
      }

      // Eğer kayıtlı chapter bulunamazsa veya yoksa: hiçbir seçim yapma (kullanıcı seçsin)
      if (!canApplyDetailState()) return;
      setSelectedChapter(null);
    } catch (e) {
      console.error('Error loading last selected chapter:', e);
      if (!canApplyDetailState()) return;
      setSelectedChapter(null);
    }
  };

  // Seçilen chapter'ı AsyncStorage'a kaydet
  const saveLastSelectedChapter = async (chapter) => {
    try {
      const storageKey = `last_selected_chapter_${deck.id}`;
      const chapterId = chapter?.id;
      if (!chapterId) {
        await AsyncStorage.removeItem(storageKey);
        return;
      }
      await AsyncStorage.setItem(storageKey, chapterId);
    } catch (e) {
      console.error('Error saving last selected chapter:', e);
      // Hata durumunda sessizce geç
    }
  };

  // Chapter seçimini yap ve kaydet (wrapper fonksiyon)
  const handleChapterSelect = (chapter) => {
    setSelectedChapter(chapter);
    saveLastSelectedChapter(chapter);
  };

  // Chapter'ları çek (mount ve focus'ta sessiz yenileme için kullanılır)
  const fetchChapters = useCallback(async () => {
    if (!deck?.id) return;
    const gen = ++chaptersFetchGenRef.current;
    try {
      const data = await listChapters(deck.id);
      if (gen !== chaptersFetchGenRef.current || !canApplyDetailState()) return;
      const availableChapters = data || [];
      setChapters(availableChapters);
      chaptersFetchedRef.current = true;

      // Son seçilen chapter'ı yükle
      await loadLastSelectedChapter(availableChapters);
      if (gen !== chaptersFetchGenRef.current || !canApplyDetailState()) return;

    } catch (e) {
      console.error('Error fetching chapters:', e);
      if (gen !== chaptersFetchGenRef.current || !canApplyDetailState()) return;
      setChapters([]);
      setSelectedChapter(null);
    }
  }, [deck?.id, currentUserId, canApplyDetailState]);

  useEffect(() => {
    chaptersFetchedRef.current = false;
    chapterProgressLoadedRef.current = false;
    setChapterProgressMap(new Map());
    if (deck?.id) {
      fetchChapters();
    }
  }, [deck?.id, currentUserId, fetchChapters]);

  useFocusEffect(
    useCallback(() => {
      if (chaptersFetchedRef.current) {
        fetchChapters();
      }
      chapterProgressLoadedRef.current = false;
      const raf = requestAnimationFrame(() => {
        fetchChapterProgressRef.current?.(false);
      });
      return () => cancelAnimationFrame(raf);
    }, [fetchChapters])
  );

  const fetchChapterProgress = useCallback(async (force = false) => {
    if (!currentUserId || chapters.length === 0) return;
    if (!force && chapterProgressLoadedRef.current) return;
    if (!force && chapterProgressPromiseRef.current) {
      return chapterProgressPromiseRef.current;
    }
    if (force) {
      chapterProgressPromiseRef.current = null;
    }

    const jobId = ++chapterProgressJobRef.current;
    if (force && canApplyDetailState()) {
      setChapterProgressMap(new Map());
      chapterProgressLoadedRef.current = false;
    }

    let p;
    p = (async () => {
      try {
        const progressMap = await getDeckChaptersProgressRpc(deck.id, currentUserId, force);
        if (!canApplyDetailState() || chapterProgressJobRef.current !== jobId) return;
        setChapterProgressMap(progressMap);
        chapterProgressLoadedRef.current = true;
      } catch (e) {
        console.error('Error fetching chapter progress:', e);
      } finally {
        if (chapterProgressPromiseRef.current === p) {
          chapterProgressPromiseRef.current = null;
        }
      }
    })();

    chapterProgressPromiseRef.current = p;
    return p;
  }, [chapters, currentUserId, deck.id, canApplyDetailState]);

  fetchChapterProgressRef.current = fetchChapterProgress;

  // İlk frame'lerden sonra bölüm progress'ini sessizce önden yükle (sheet açılınca hazır olsun; InteractionManager kaldırıldı)
  useEffect(() => {
    if (!currentUserId || chapters.length === 0) return undefined;
    let cancelled = false;
    let raf2 = null;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (!cancelled) fetchChapterProgress(false);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      if (raf2 != null) cancelAnimationFrame(raf2);
    };
  }, [chapters, currentUserId, deck.id, fetchChapterProgress]);

  useEffect(() => {
    if (chapterSheetVisible) {
      chapterSheetModalRef.current?.present();
      return;
    }
    chapterSheetModalRef.current?.dismiss();
  }, [chapterSheetVisible]);

  const navigateToSwipeDeck = useCallback(
    async (chapter) => {
      // "Started this deck" is written in the background: the session doesn't
      // need it, and waiting for it held the swipe screen back one round trip.
      if (userId) {
        insertDeckStats(deck.id, userId).catch((error) => console.log('Deck stats log error:', error));
      }
      const chapterParam = swipeChapterParam(chapter);
      // Usually already started when the chapter was tapped; does nothing then.
      prefetchSwipeStart({ userId, deckId: deck.id, chapter: chapterParam });
      navigation.navigate('SwipeDeck', { deck, chapter: chapterParam });
    },
    [userId, deck, navigation]
  );

  const startMode = useCallback(async (mode, chapter) => {
    if (mode === STUDY_MODES.swipe) {
      await navigateToSwipeDeck(chapter);
      return;
    }
    navigation.navigate('DeckQuiz', {
      deck,
      chapter: chapter?.id === 'action' ? undefined : chapter,
      mode,
    });
  }, [navigateToSwipeDeck, navigation, deck]);
  startModeRef.current = startMode;

  // Starts the mode picked in the sheet, once: when the sheet has closed, or
  // from the fallback timer.
  const flushPendingStart = useCallback(() => {
    if (pendingStartTimerRef.current) {
      clearTimeout(pendingStartTimerRef.current);
      pendingStartTimerRef.current = null;
    }
    const pending = pendingStartRef.current;
    pendingStartRef.current = null;
    if (!pending || !canApplyDetailState()) return;
    startModeRef.current?.(pending.mode, pending.chapter);
  }, [canApplyDetailState]);

  useEffect(() => () => {
    if (pendingStartTimerRef.current) clearTimeout(pendingStartTimerRef.current);
  }, []);

  // A mode opens the chapter sheet (the last chapter picked stays marked).
  // Without chapters there is nothing to pick: it starts on the whole deck.
  const openModeSheet = useCallback((mode) => {
    // A mode picked in the sheet is starting (the sheet is closing).
    if (pendingStartRef.current) return;
    // Games need a few cards; say so instead of opening an empty game.
    if (mode !== STUDY_MODES.swipe && !progressLoading && deckStats.total < GAME_MIN_CARDS) {
      triggerHaptic('warning');
      Alert.alert(
        mode === STUDY_MODES.quiz ? t('deckDetail.modeQuiz', 'Bil Bakalım') : t('deckDetail.modeMatch', 'Eşini Bul'),
        t('deckDetail.gameNeedsCards', { count: GAME_MIN_CARDS, defaultValue: 'Bu mod için destede en az {{count}} kart olmalı.' })
      );
      return;
    }
    triggerHaptic(mode === STUDY_MODES.swipe ? 'heavy' : 'light');
    if (chaptersFetchedRef.current && chapters.length === 0) {
      startMode(mode, ACTION_CHAPTER);
      return;
    }
    setSheetMode(mode);
    setChapterSheetVisible(true);
    // Do not block sheet opening on network.
    fetchChapterProgress(false);
  }, [chapters.length, startMode, fetchChapterProgress, progressLoading, deckStats.total, t]);

  const modeTitles = {
    [STUDY_MODES.swipe]: t('deckDetail.modeSwipe', 'Kaydırarak çalış'),
    [STUDY_MODES.quiz]: t('deckDetail.modeQuiz', 'Bil Bakalım'),
    [STUDY_MODES.match]: t('deckDetail.modeMatch', 'Eşini Bul'),
  };
  const gamesEnabled = progressLoading || deckStats.total >= GAME_MIN_CARDS;
  const learnedPct = deckStats.total > 0 ? Math.round((deckStats.learned / deckStats.total) * 100) : 0;
  const formatPercent = (pct) => t('deckDetail.percent', { pct, defaultValue: '%{{pct}}' });

  // Under "Kaydırarak çalış": the chapter it will start with.
  const selectedChapterText = (() => {
    const allCards = t('deckDetail.allCards', 'Tüm kartlar');
    if (chaptersFetchedRef.current && chapters.length === 0) return allCards;
    if (selectedChapter?.id === 'action') return t('deckDetail.action', 'Tüm kartlar');
    if (selectedChapter?.id) {
      const name = `${t('chapters.chapter', 'Bölüm')} ${selectedChapter.ordinal}`;
      const p = chapterProgressMap.get(selectedChapter.id);
      if (!p?.total) return name;
      return `${name} · ${formatPercent(Math.round((p.learned / p.total) * 100))} ${t('deckDetail.learned', 'Öğrenildi')}`;
    }
    return t('deckDetail.selectChapterTitle', 'Bölüm seç');
  })();

  const handleToggleFavorite = async () => {
    // 1. KULLANICIYI BEKLETME: Kalbi anında doldur/boşalt ve titret
    const previousState = isFavorite;
    setIsFavorite(!previousState);
    triggerHaptic('medium');

    // 2. ARKA PLAN: Kullanıcı kalbi değişmiş görürken biz sessizce veritabanını güncelliyoruz
    try {
      if (!userId) return;

      if (previousState) {
        // Önceden favoriydi, demek ki butona basıp ÇIKARDI
        await removeFavoriteDeck(userId, deck.id);
      } else {
        // Önceden favori değildi, demek ki butona basıp EKLEDİ
        await addFavoriteDeck(userId, deck.id);
      }
    } catch {
      // 3. HATA DURUMU: İnternet koptuysa kalbi çaktırmadan eski haline geri çevir (Rollback)
      setIsFavorite(previousState);
    }
  };

  // Too few cards to share: say how many are needed and how many there are.
  const showShareNeedsCards = (current) => {
    triggerHaptic('warning');
    const needs = t('deckDetail.shareNeedsCards', { count: SHARE_MIN_CARDS, defaultValue: 'Toplulukta paylaşmak için destede en az {{count}} kart olmalı.' });
    const now = current != null
      ? `\n\n${t('deckDetail.shareCardCount', { current, defaultValue: 'Destedeki kart sayısı: {{current}}' })}`
      : '';
    Alert.alert(t('deckDetail.shareWithCommunity', 'Toplulukta Paylaş'), `${needs}${now}`);
  };

  const updateShareSetting = async (newValue) => {
    if (shareLoading) return;
    setShareLoading(true);
    try {
      await updateDeckShare(deck.id, userId, newValue);

      setIsShared(newValue);
      setDeck((prev) => (prev ? { ...prev, is_shared: newValue } : prev));
      Alert.alert(t('common.success', 'Success'), t('deckDetail.shareUpdated', 'Sharing settings updated'));
    } catch (e) {
      // The database refused: the deck has fewer cards than it may be shared with.
      if (String(e?.message || '').includes('min_cards_to_share')) {
        showShareNeedsCards(null);
      } else {
        Alert.alert(t('common.error', 'Error'), t('deckDetail.shareUpdateError', 'Sharing settings could not be updated'));
      }
    } finally {
      setShareLoading(false);
    }
  };

  // From the ⋯ menu. Nothing changes until the user confirms.
  const handleToggleShare = (nextValue) => {
    if (shareLoading) return;
    if (nextValue) {
      const cardCount = progressLoading ? deck?.card_count : deckStats.total;
      if (cardCount != null && cardCount < SHARE_MIN_CARDS) {
        showShareNeedsCards(cardCount);
        return;
      }
    }
    triggerHaptic('medium');
    if (nextValue) {
      Alert.alert(
        t('deckDetail.shareWithCommunity', 'Toplulukta Paylaş'),
        `${t('deckDetail.shareDetailsText', 'Bu deste toplulukla paylaşıldığında diğer kullanıcılar tarafından görüntülenebilir ve kullanılabilir. Paylaşım aktifken yeni bölüm veya kart ekleyemez, mevcut içerikleri silemezsin. Paylaşımı istediğin zaman kapatabilirsin.')}\n\n${t('deckDetail.shareConfirmQuestion', 'Onaylıyor musun?')}`,
        [
          { text: t('common.no', 'Hayır'), style: 'cancel' },
          { text: t('common.yes', 'Evet'), onPress: () => updateShareSetting(true) },
        ],
        { cancelable: true }
      );
    } else {
      Alert.alert(
        t('deckDetail.unshare', 'Paylaşımdan kaldır'),
        t(
          'deckDetail.shareUnshareConfirmMessage',
          'Desteyi topluluktan kaldırmak istediğine emin misin? Artık diğer kullanıcılar bu desteyi göremeyecek.'
        ),
        [
          { text: t('common.no', 'Hayır'), style: 'cancel' },
          { text: t('common.yes', 'Evet'), style: 'destructive', onPress: () => updateShareSetting(false) },
        ],
        { cancelable: true }
      );
    }
  };

  // Delete deck fonksiyonu
  const handleDeleteDeck = async () => {
    Alert.alert(
      t('deckDetail.deleteDeck', 'Desteyi Sil'),
      t('deckDetail.deleteConfirmMessage', 'Bu desteyi silmek istediğinize emin misiniz? Bu işlem geri alınamaz.'),
      [
        { text: t('common.cancel', 'İptal'), style: 'cancel' },
        {
          text: t('common.delete', 'Sil'),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteDeck(deck.id);

              Alert.alert(
                t('common.success', 'Başarılı'),
                t('deckDetail.deleteSuccess', 'Deste başarıyla silindi.'),
                [{ text: t('common.ok', 'Tamam'), onPress: () => navigation.goBack() }]
              );
            } catch {
              Alert.alert(
                t('common.error', 'Hata'),
                t('deckDetail.deleteError', 'Deste silinirken bir hata oluştu.')
              );
            }
          },
        },
      ],
      { cancelable: true }
    );
  };



  const openReportUserModal = async () => {
    if (!deck?.user_id) return;
    if (!userId) { showError(t('common.error')); return; }
    try {
      const codes = await BlockService.getMyReportReasonCodesForTarget(userId, 'user', deck.user_id);
      setReportModalAlreadyCodes(codes);
      setReportModalType('user');
      setReportModalTargetId(deck.user_id);
      setReportModalVisible(true);
    } catch (e) {
      console.error('Moderation action error:', e?.message || e);
      showError(t('common.error', 'Bir hata oluştu'));
    }
  };

  const handleBlockUser = () => {
    if (!deck?.user_id) return;
    Alert.alert(
      t('moderation.blockUser'),
      t('moderation.confirmBlock'),
      [
        { text: t('moderation.cancel'), style: 'cancel' },
        {
          text: t('common.ok'),
          onPress: async () => {
            try {
              if (!userId) { showError(t('common.error')); return; }
              await BlockService.blockUser(userId, deck.user_id);
              showSuccess(t('moderation.blocked'));
              navigation.goBack();
            } catch (err) {
              console.error('Moderation action error:', err?.message || err);
              showError(t('common.error', 'Bir hata oluştu'));
            }
          },
        },
      ]
    );
  };

  const handleHideDeck = async () => {
    if (!deck?.id) return;
    try {
      if (!userId) { showError(t('common.error')); return; }
      await BlockService.hideDeck(userId, deck.id);
      showSuccess(t('moderation.deckHidden'));
      navigation.goBack();
    } catch (e) {
      console.error('Moderation action error:', e?.message || e);
      showError(t('common.error', 'Bir hata oluştu'));
    }
  };

  const openReportDeckModal = async () => {
    if (!deck?.id) return;
    if (!userId) { showError(t('common.error')); return; }
    try {
      const codes = await BlockService.getMyReportReasonCodesForTarget(userId, 'deck', deck.id);
      setReportModalAlreadyCodes(codes);
      setReportModalType('deck');
      setReportModalTargetId(deck.id);
      setReportModalVisible(true);
    } catch (e) {
      console.error('Moderation action error:', e?.message || e);
      showError(t('common.error', 'Bir hata oluştu'));
    }
  };

  const handleReportModalSubmit = async (reasonCode, reasonText) => {
    if (!userId || !reportModalTargetId) return;
    try {
      if (reportModalType === 'user') {
        await BlockService.reportUser(userId, reportModalTargetId, reasonCode, reasonText);
      } else if (reportModalType === 'deck') {
        await BlockService.reportDeck(userId, reportModalTargetId, reasonCode, reasonText);
      } else if (reportModalType === 'card') {
        await BlockService.reportCard(userId, reportModalTargetId, reasonCode, reasonText);
        if (sharedCard?.id === reportModalTargetId) {
          setSharedCardVisible(false);
          setSharedCard(null);
        }
        fetchProgressFromAPI(false, true);
      }
      showSuccess(t('moderation.reportReceived'));
    } catch (e) {
      if (e?.code === '23505') showError(t('moderation.alreadyReported'));
      else {
        console.error('Moderation action error:', e?.message || e);
        showError(t('common.error', 'Bir hata oluştu'));
      }
      throw e;
    }
  };

  // Widget: is this deck one of the decks the home/lock screen widget shows?
  useEffect(() => {
    if (!currentUserId || !deck?.id) return undefined;
    let alive = true;
    const load = () => isDeckInWidget(currentUserId, deck.id).then((v) => { if (alive) setInWidget(v); });
    load();
    const unsubscribe = subscribeWidgetChanges(load);
    return () => { alive = false; unsubscribe(); };
  }, [currentUserId, deck?.id]);

  const handleToggleWidget = async () => {
    const next = !inWidget;
    try {
      const ok = await setDeckInWidget(currentUserId, { id: deck.id, name: deck.name }, next);
      if (!ok) {
        showError(t('widget.tooManyDecks', { count: WIDGET_MAX_DECKS, defaultValue: 'Widget en fazla {{count}} deste gösterebilir' }));
        return;
      }
      setInWidget(next);
      showSuccess(next ? t('widget.addedToWidget', "Deste widget'a eklendi") : t('widget.removedFromWidget', "Deste widget'tan kaldırıldı"));
    } catch (e) {
      console.error('Widget deck toggle error:', e?.message || e);
      showError(t('common.error', 'Bir hata oluştu'));
    }
  };

  // Deep-linked card (`?card=<cardId>`): open CardDetailSheet over this deck.
  useEffect(() => {
    if (!initialCardId || !deck?.id) return undefined;
    const token = `${initialCardId}:${linkKey ?? ''}`;
    if (handledCardLinkRef.current === token) return undefined;

    let cancelled = false;
    (async () => {
      try {
        const [card, reported, favCardIds] = await Promise.all([
          getCardDetail(initialCardId),
          userId ? isCardReportedByUser(userId, initialCardId) : Promise.resolve(false),
          userId ? getFavoriteCardIds(userId) : Promise.resolve([]),
        ]);
        if (cancelled || !canApplyDetailState() || handledCardLinkRef.current === token) return;
        handledCardLinkRef.current = token;
        if (!card || reported || String(card.deck_id) !== String(deck.id)) {
          showError(t('share.cardUnavailable', 'Bu kart artık mevcut değil.'));
          return;
        }
        setSharedCard(card);
        setSharedCardFavorite(Boolean(favCardIds?.includes(card.id)));
        setSharedCardVisible(true);
      } catch {
        if (!cancelled && canApplyDetailState() && handledCardLinkRef.current !== token) {
          handledCardLinkRef.current = token;
          showError(t('share.cardUnavailable', 'Bu kart artık mevcut değil.'));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialCardId, linkKey, deck?.id, userId, canApplyDetailState, showError, t]);

  // Back from EditCard after editing the deep-linked card.
  useEffect(() => {
    if (!editedCard) return;
    navigation.setParams({ editedCard: undefined });
    setSharedCard((prev) => ({ ...(prev || {}), ...editedCard }));
    setSharedCardVisible(true);
  }, [editedCard, navigation]);

  const handleToggleSharedCardFavorite = useCallback(async (card) => {
    if (!userId || !card?.id) return;
    const prev = sharedCardFavorite;
    setSharedCardFavorite(!prev);
    try {
      if (prev) await removeFavoriteCard(userId, card.id);
      else await addFavoriteCard(userId, card.id);
    } catch {
      setSharedCardFavorite(prev);
    }
  }, [userId, sharedCardFavorite]);

  const openReportSharedCardModal = useCallback(async (card) => {
    if (!card?.id || !userId) return;
    try {
      const codes = await BlockService.getMyReportReasonCodesForTarget(userId, 'card', card.id);
      setReportModalAlreadyCodes(codes);
      setReportModalType('card');
      setReportModalTargetId(card.id);
      setReportModalVisible(true);
    } catch (e) {
      console.error('Moderation action error:', e?.message || e);
      showError(t('common.error', 'Bir hata oluştu'));
    }
  }, [userId, showError, t]);

  const handleEditSharedCard = useCallback((card) => {
    navigation.navigate('EditCard', { card, deck, returnKey: routeKey });
  }, [navigation, deck, routeKey]);

  const handleDeleteSharedCard = useCallback((card) => {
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
              await deleteCard(card.id, deck.id);
              setSharedCardVisible(false);
              setSharedCard(null);
              showSuccess(t('cardDetail.deleteSuccess', 'Kart başarıyla silindi'));
              fetchProgressFromAPI(false, true);
            } catch {
              showError(t('cardDetail.deleteError', 'Kart silinemedi'));
            }
          },
        },
      ]
    );
  }, [deck.id, showSuccess, showError, t]);

  const handleShareDeckLink = async () => {
    const shareDeck = { ...deck, is_shared: isShared };
    if (!isDeckShareable(shareDeck)) {
      Alert.alert(
        t('share.privateDeckTitle', 'Deste şu an gizli'),
        t('share.privateDeckMessage', 'Bağlantı paylaşmak için önce desteyi toplulukta paylaşmalısın.'),
        [
          { text: t('common.cancel', 'İptal'), style: 'cancel' },
          {
            text: t('deckDetail.shareWithCommunity', 'Toplulukta Paylaş'),
            onPress: () => handleToggleShare(true),
          },
        ]
      );
      return;
    }
    try {
      await shareDeckLink(shareDeck, t);
    } catch (e) {
      console.error('Deck share error:', e?.message || e);
      showError(t('share.shareError', 'Paylaşım başlatılamadı'));
    }
  };

  // A native menu runs its action as it closes; wait for that before
  // presenting a sheet so the two animations don't overlap.
  moreMenuActionsRef.current = {
    edit: () => navigation.navigate('DeckEdit', {
      deck,
      categoryInfo: categoryInfo || deck.categories || null,
      selectedLanguageIds: decksLanguages,
    }),
    delete: handleDeleteDeck,
    shareLink: () => setTimeout(() => handleShareDeckLink(), 250),
    shareImage: () => setTimeout(() => setDeckPosterVisible(true), 250),
    share: () => setTimeout(() => handleToggleShare(!isShared), 250),
    report: () => setTimeout(openReportDeckModal, 250),
    hide: handleHideDeck,
    widget: handleToggleWidget,
  };

  // Scrolled past the hero: a strip in the hero's colours fades in behind the
  // transparent header, and the deck name moves into it.
  const collapseEnd = Math.max(1, (heroSize?.h ?? 400) - headerHeight);
  const collapseStart = Math.max(0, collapseEnd - 60);
  const collapsedOpacity = useMemo(() => scrollY.interpolate({
    inputRange: [collapseStart, collapseEnd],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  }), [scrollY, collapseStart, collapseEnd]);

  // Header'a sadece dinamik sağ ikonları ekle; sabit header ayarları AppNavigator'da,
  // kaydırılınca beliren başlık ise collapsedBar içinde (ilk açılışta Android/iOS
  // native header yenileme sapmalarını önler).
  React.useLayoutEffect(() => {
    if (!isFocused) return;
    const widgetAction = inWidget
      ? { id: 'widget', title: t('widget.removeFromWidget', "Widget'tan kaldır"), image: menuIcon('widgetRemove') }
      : { id: 'widget', title: t('widget.showInWidget', "Widget'ta göster"), image: menuIcon('widgetAdd') };
    navigation.setOptions({
      headerRight: () => (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 16,
            paddingHorizontal: 8,
            minWidth: 72,
          }}
        >
          <TouchableOpacity
            onPress={handleToggleFavorite}
            activeOpacity={0.7}
            hitSlop={{ top: 15, bottom: 15, left: 8, right: 8 }}
          >
            <PhosphorIcon
              icon={isFavorite ? ICONS.favorite : ICONS.favoriteOff}
              size={24}
              color={isFavorite ? '#F98A21' : colors.text}
            />
          </TouchableOpacity>

          <View style={{ width: 24, alignItems: 'center' }}>
            {currentUserId ? (
              <MenuView
                actions={
                  deck?.user_id === currentUserId
                    ? [
                        { id: 'edit', title: t('deckDetail.edit', 'Desteyi Düzenle'), image: menuIcon('edit') },
                        { id: 'shareLink', title: t('share.shareLink', 'Bağlantıyı paylaş'), image: menuIcon('shareLink') },
                        { id: 'shareImage', title: t('share.shareImage', 'Görsel olarak paylaş'), image: menuIcon('shareImage') },
                        isShared
                          ? { id: 'share', title: t('deckDetail.unshare', 'Paylaşımdan kaldır'), image: menuIcon('unshare') }
                          : { id: 'share', title: t('deckDetail.shareWithCommunity', 'Toplulukta Paylaş'), image: menuIcon('share') },
                        widgetAction,
                        { id: 'delete', title: t('deckDetail.deleteDeck', 'Desteyi Sil'), image: menuIcon('delete'), attributes: { destructive: true } },
                      ]
                    : [
                        { id: 'shareLink', title: t('share.shareLink', 'Bağlantıyı paylaş'), image: menuIcon('shareLink') },
                        { id: 'shareImage', title: t('share.shareImage', 'Görsel olarak paylaş'), image: menuIcon('shareImage') },
                        widgetAction,
                        { id: 'report', title: t('moderation.reportDeck'), image: menuIcon('report') },
                        { id: 'hide', title: t('moderation.hideDeck'), image: menuIcon('hide'), attributes: { destructive: true } },
                      ]
                }
                onOpenMenu={() => triggerHaptic('selection')}
                onPressAction={({ nativeEvent }) => moreMenuActionsRef.current[nativeEvent.event]?.()}
                style={styles.headerMenuHost}
              >
                <View style={styles.headerMenuTrigger}>
                  <PhosphorIcon icon={ICONS.more} size={24} color={colors.text} />
                </View>
              </MenuView>
            ) : null}
          </View>
        </View>
      ),
    });
  }, [navigation, colors.text, isFavorite, isShared, inWidget, currentUserId, deck?.user_id, isFocused, t]);

  // Kategori gradient'i al
  const getCategoryGradient = (sortOrder) => {
    if (colors.categoryColors && colors.categoryColors[sortOrder]) {
      return colors.categoryColors[sortOrder];
    }
    return ['#F98A21', '#FF6B35'];
  };

  const showAddCardFab =
    currentUserId &&
    deck.user_id === currentUserId &&
    !isShared;

  // ---- Deck tutorial ----
  const isDeckOwner = Boolean(currentUserId) && deck?.user_id === currentUserId;
  const deckTutorialSteps = useMemo(() => {
    // Shared by both guides: the main study button and the games card.
    const startStep = {
      target: 'start', radius: 26, pad: 6, icon: ICONS.play,
      title: t('deckDetail.modeSwipe', 'Kaydırarak çalış'),
      // How swiping works is shown by the swipe screen's own guide.
      description: t('deckDetail.tutorial.startDesc', 'Dokun ve bölümü seç. Altındaki yazı hangi bölümle başlayacağını gösterir.'),
    };
    const gamesStep = {
      target: 'modes', radius: 26, pad: 6, icon: ICONS.quiz,
      title: t('deckDetail.tutorial.modesTitle', 'Bil Bakalım ve Eşini Bul'),
      description: t('deckDetail.tutorial.modesDesc', 'Kendini sına. İlerlemeni etkilemez.'),
      points: [
        { icon: ICONS.quiz, text: t('deckDetail.tutorial.modesQuiz', 'Bil Bakalım: 4 şıktan doğruyu bul; sesli de oynanır.') },
        { icon: ICONS.match, text: t('deckDetail.tutorial.modesMatch', 'Eşini Bul: soruları cevaplarıyla eşleştir.') },
      ],
    };
    if (deckTutorial === 'owner') {
      return [
        showAddCardFab && {
          target: 'fab', radius: 30, pad: 6, icon: ICONS.add,
          title: t('deckDetail.tutorial.addTitle', 'Kart ekle'),
          description: t('deckDetail.tutorial.addDesc', 'Destene kart eklemek için bu butona dokun.'),
          points: [
            { icon: ICONS.createCard, text: t('deckDetail.tutorial.addOne', 'Tek tek: Soru ve cevabı yazarak kart oluştur.') },
            { icon: ICONS.csvFile, text: t('deckDetail.tutorial.addCsv', 'Toplu: Kart ekleme ekranındaki CSV ile Yükle seçeneğiyle yüzlerce kartı tek seferde ekle.') },
          ],
        },
        {
          target: 'chapters', radius: 18, pad: 4, icon: ICONS.chapter,
          title: t('deckDetail.tutorial.chaptersTitle', 'Bölümler'),
          description: t('deckDetail.tutorial.chaptersOwnerDesc', 'Kartlarını bölümlere ayır; her bölümü ayrı ayrı çalışabilirsin.'),
        },
        startStep,
        gamesStep,
      ].filter(Boolean);
    }
    if (deckTutorial === 'visitor') {
      return [
        startStep,
        gamesStep,
        {
          target: 'cards', radius: 18, pad: 4, icon: ICONS.stack,
          title: t('deckDetail.tutorial.cardsTitle', 'Kartlar'),
          description: t('deckDetail.tutorial.cardsDesc', 'Çalışmadan önce bütün kartlara göz atabilir, arama yapabilirsin.'),
        },
      ];
    }
    return [];
  }, [deckTutorial, showAddCardFab, t]);

  // Measures a target relative to the screen root; content targets are first
  // scrolled so they sit in the upper part of the screen, with room for the card.
  const measureDeckTutorialTarget = useCallback(async (target) => {
    const nodesFor = {
      fab: [tutorialFabRef],
      start: [tutorialStartRef],
      modes: [tutorialModesRef],
      cards: [tutorialCardsRef],
      chapters: [tutorialChaptersRef],
    };
    const measureUnion = async () => {
      const rects = (await Promise.all((nodesFor[target] || []).map((r) => measureNodeInWindow(r.current)))).filter(Boolean);
      if (!rects.length) return null;
      const x = Math.min(...rects.map((r) => r.x));
      const y = Math.min(...rects.map((r) => r.y));
      return {
        x, y,
        width: Math.max(...rects.map((r) => r.x + r.width)) - x,
        height: Math.max(...rects.map((r) => r.y + r.height)) - y,
      };
    };
    const root = await measureNodeInWindow(tutorialRootRef.current);
    let rect = await measureUnion();
    if (!root || !rect) return null;
    if (DECK_TUTORIAL_SCROLL_TARGETS.has(target)) {
      const desiredTop = root.y + Math.max(insets.top + 80, root.height * 0.22);
      const delta = rect.y - desiredTop;
      if (Math.abs(delta) > 24) {
        scrollViewRef.current?.scrollTo({ y: Math.max(0, scrollOffsetRef.current + delta), animated: true });
        await wait(380);
        rect = (await measureUnion()) || rect;
      }
    }
    return { x: rect.x - root.x, y: rect.y - root.y, width: rect.width, height: rect.height };
  }, [insets.top]);

  const goToDeckTutorialStep = useCallback(async (steps, index) => {
    if (deckTutorialBusyRef.current) return;
    deckTutorialBusyRef.current = true;
    try {
      const step = steps[index];
      const layout = step ? await measureDeckTutorialTarget(step.target) : null;
      if (!deckDetailMountedRef.current) return;
      if (step) setDeckTutorialLayouts((prev) => ({ ...prev, [step.target]: layout }));
      deckTutorialStepRef.current = index;
      setDeckTutorialStep(index);
    } finally {
      deckTutorialBusyRef.current = false;
    }
  }, [measureDeckTutorialTarget]);

  // Start once per mount, after the numbers loaded and the entrance animation ran.
  useEffect(() => {
    if (deckTutorialCheckedRef.current || progressLoading || !isFocused || !deck?.id || sharedCardVisible || initialCardId) return;
    deckTutorialCheckedRef.current = true;
    const kind = isDeckOwner ? 'owner' : 'visitor';
    (async () => {
      let seen = 'true';
      try { seen = await AsyncStorage.getItem(DECK_TUTORIAL_KEYS[kind]); } catch { /* storage unreadable: skip the guide */ }
      if (seen) return;
      await wait(700);
      if (!deckDetailMountedRef.current || !detailScreenActiveRef.current) {
        deckTutorialCheckedRef.current = false; // left meanwhile: try again on the next focus
        return;
      }
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      setDeckTutorialLayouts({});
      deckTutorialStepRef.current = -1;
      setDeckTutorialStep(-1); // hidden until the first target is measured
      setDeckTutorial(kind);
    })();
  }, [progressLoading, isFocused, deck?.id, isDeckOwner, sharedCardVisible, initialCardId]);

  // First step: measured once the steps for the chosen guide exist.
  useEffect(() => {
    if (!deckTutorial || deckTutorialStepRef.current !== -1 || !deckTutorialSteps.length) return;
    goToDeckTutorialStep(deckTutorialSteps, 0);
  }, [deckTutorial, deckTutorialSteps, goToDeckTutorialStep]);

  const handleDeckTutorialStepChange = useCallback((updater) => {
    const current = deckTutorialStepRef.current;
    const next = typeof updater === 'function' ? updater(current) : updater;
    if (next === current) return;
    goToDeckTutorialStep(deckTutorialSteps, next);
  }, [deckTutorialSteps, goToDeckTutorialStep]);

  const completeDeckTutorial = useCallback(() => {
    const kind = deckTutorial;
    setDeckTutorial(null);
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
    if (kind) AsyncStorage.setItem(DECK_TUTORIAL_KEYS[kind], 'true').catch(() => {});
  }, [deckTutorial]);

  const handleAddCard = () => {
    // Buton animasyon durumunu sıfırla
    addCardFabPressed.value = 0;

    // Anında geri bildirim ver ve sayfaya geç
    triggerHaptic('light');
    requestAnimationFrame(() => {
      navigation.navigate('AddCard', { deck });
    });
  };
  
  // The add-card FAB (~56 tall) sits at the bottom; leave room for it.
  const scrollContentPaddingBottom = listBottomInset + (showAddCardFab ? 76 : 0);

  const heroGradientColors = getCategoryGradient(categoryInfo?.sort_order);
  const sheetDeck = useMemo(() => ({ ...deck, is_shared: isShared }), [deck, isShared]);
  return (
    <SafeAreaView edges={['left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
      {backdropReady ? (
        <HeroPullBackdrop
          scrollY={scrollY}
          heroSize={heroSize}
          colors={heroGradientColors}
          start={HERO_GRADIENT_START}
          end={HERO_GRADIENT_END}
        />
      ) : null}

      <Animated.ScrollView
        ref={scrollViewRef}
        contentContainerStyle={{ paddingBottom: scrollContentPaddingBottom }}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={
          isFocused ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="#FFFFFF"
              colors={[colors.buttonColor]}
              // The hero starts under the status bar; keep the spinner below it.
              progressViewOffset={insets.top}
            />
          ) : undefined
        }
      >
        {/* Hero: category gradient, bottom corners like Home's hero */}
        <EntranceBlock anim={heroAnim} scaleFrom={1.05}>
          <LinearGradient
            colors={heroGradientColors}
            start={HERO_GRADIENT_START}
            end={HERO_GRADIENT_END}
            style={[styles.heroGradient, { paddingTop: insets.top + 60 }]}
            onLayout={onHeroLayout}
          >
            {/* Decor, same language as the deck cards: a soft light from the
                top-left corner and the category icon large and tilted,
                bleeding off the right edge. Nothing touches the hero's top
                edge, so the pull-to-refresh stretch never reveals a clipped
                shape. */}
            <View style={styles.heroDecor} pointerEvents="none">
              <LinearGradient
                colors={CARD_CORNER_LIGHT}
                locations={[0, 0.6]}
                start={{ x: 0, y: 0 }}
                end={{ x: 0.7, y: 0.8 }}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.heroDecorIcon}>
                <PhosphorIcon icon={getCategoryDecorIcon(categoryInfo?.sort_order)} size={HERO_ICON_SIZE} color={CATEGORY_DECOR_COLOR} />
              </View>
            </View>

            <Text style={[styles.heroTitle, { lineHeight: lineHeightFor(deck.name, 32) }]}>{deck.name}</Text>
{deck.to_name ? <Text style={[styles.heroSubtitle, { lineHeight: lineHeightFor(deck.to_name, 24) }]}>{deck.to_name}</Text> : null}

            {/* Description - Expandable */}
            {deck.description && deck.description.trim().length > 0 && (
              <View style={styles.heroDescWrap}>
                {/* Hidden text for measuring actual lines */}
                <Text
                  style={[styles.heroDesc, { position: 'absolute', opacity: 0 }]}
                  onTextLayout={(e) => {
                    if (!descriptionLayoutDone.current) {
                      descriptionLayoutDone.current = true;
                      setDescriptionNeedsExpand(e.nativeEvent.lines.length > 1);
                    }
                  }}
                >
                  {deck.description}
                </Text>
                <Text style={styles.heroDesc} numberOfLines={descriptionExpanded ? undefined : 1}>
                  {deck.description}
                </Text>
                {descriptionNeedsExpand && (
                  <TouchableOpacity
                    onPress={() => setDescriptionExpanded(!descriptionExpanded)}
                    activeOpacity={0.7}
                    style={styles.heroExpandButton}
                  >
                    <Text style={styles.heroExpandButtonText}>
                      {descriptionExpanded ? t('common.showLess', 'Daha az göster') : t('common.showMore', 'Daha fazla göster')}
                    </Text>
                    <PhosphorIcon
                      icon={ICONS.dropdown}
                      size={12}
                      color="rgba(255,255,255,0.9)"
                      style={{ transform: [{ rotate: descriptionExpanded ? '180deg' : '0deg' }] }}
                    />
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Creator chip (on someone else's deck it opens report / block);
                on the right, the owner sees whether the deck is shared. */}
            <View style={styles.creatorRow}>
            {(deck.is_admin_created || deck.user_id) && (
              (currentUserId && deck.user_id !== currentUserId && !deck.is_admin_created) ? (
                <View style={styles.creatorChipSlot}>
                  <View style={styles.creatorChip} onLayout={onCreatorChipLayout} pointerEvents="none">
                    <Image
                      source={
                        deck.profiles?.image_url
                          ? { uri: deck.profiles.image_url }
                          : require('../../assets/images/avatar_default.webp')
                      }
                      style={styles.creatorAvatar}
                    />
                    <Text style={styles.creatorName}>
                      {deck.profiles?.username || t('common.user', 'Kullanıcı')}
                    </Text>
                    <PhosphorIcon icon={ICONS.dropdown} size={12} color="rgba(255,255,255,0.9)" />
                  </View>
                  <MenuView
                    actions={[
                      { id: 'reportUser', title: t('moderation.reportUser'), image: menuIcon('report') },
                      { id: 'blockUser', title: t('moderation.blockUser'), image: menuIcon('block'), attributes: { destructive: true } },
                    ]}
                    onOpenMenu={() => triggerHaptic('selection')}
                    onPressAction={({ nativeEvent }) => {
                      if (nativeEvent.event === 'reportUser') setTimeout(openReportUserModal, 250);
                      else if (nativeEvent.event === 'blockUser') handleBlockUser();
                    }}
                    style={StyleSheet.absoluteFill}
                  >
                    <View style={creatorChipSize} />
                  </MenuView>
                </View>
              ) : (
                <View style={styles.creatorChip}>
                  <Image
                    source={
                      deck.is_admin_created
                        ? require('../../assets/images/app_icon.png')
                        : deck.profiles?.image_url
                          ? { uri: deck.profiles.image_url }
                          : require('../../assets/images/avatar_default.webp')
                    }
                    style={styles.creatorAvatar}
                  />
                  <Text style={styles.creatorName}>
                    {deck.profiles?.username || t('common.user', 'Kullanıcı')}
                  </Text>
                </View>
              )
            )}
            {/* Badges on the right: in the widget, shared in the community. */}
            {inWidget || (isShared && !deck?.is_admin_created) ? (
              <View style={styles.badges}>
                {inWidget ? (
                  <View style={styles.sharedBadge} accessible accessibilityLabel={t('widget.title', 'Widget')}>
                    <PhosphorIcon icon={ICONS.widget} size={16} color="#fff" />
                  </View>
                ) : null}
                {isShared && !deck?.is_admin_created ? (
                  <View
                    style={styles.sharedBadge}
                    accessible
                    accessibilityLabel={t('deckDetail.sharedChip', 'Toplulukta')}
                  >
                    <PhosphorIcon icon={ICONS.community} size={16} color="#fff" />
                  </View>
                ) : null}
              </View>
            ) : null}
            </View>
          </LinearGradient>
        </EntranceBlock>

        {/* Progress: one bar (learned / learning / new) and four numbers */}
        <EntranceBlock anim={statsAnim} translateYFrom={24} style={styles.section}>
          <View style={styles.progressHeader}>
            <Text style={[styles.progressPercent, { color: colors.text }]}>
              {progressLoading ? '–' : formatPercent(learnedPct)}
            </Text>
            <Text style={[styles.progressPercentLabel, { color: colors.muted }]}>{t('deckDetail.learned', 'Öğrenildi')}</Text>
          </View>
          {/* Rounded segments with a small gap; empty ones are left out */}
          <View
            style={[
              styles.progressTrack,
              // the grey track only while there is nothing to fill it, so it never shows between the segments
              { backgroundColor: !progressLoading && deckStats.total > 0 ? 'transparent' : (colors.progressBar || 'rgba(255,255,255,0.08)') },
            ]}
          >
            {!progressLoading && deckStats.total > 0
              ? ['learned', 'learning', 'new'].filter((key) => deckStats[key] > 0).map((key) => (
                <LinearGradient
                  key={key}
                  colors={PROGRESS_GRADIENTS[key]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={[styles.progressSegment, { flex: deckStats[key] }]}
                />
              ))
              : null}
          </View>
          <View style={styles.statsRow}>
            {[
              // Label icons = the status icons on the card rows, so they explain them.
              { key: 'total', value: deckStats.total, label: t('deckDetail.cards', 'Kart'), icon: ICONS.stack, color: colors.muted },
              { key: 'learned', value: deckStats.learned, label: t('deckDetail.learned', 'Öğrenildi'), icon: ICONS.learned, color: PROGRESS_COLORS.learned },
              { key: 'learning', value: deckStats.learning, label: t('deckDetail.learning', 'Öğreniliyor'), icon: ICONS.fire, color: PROGRESS_COLORS.learning },
              { key: 'new', value: deckStats.new, label: t('deckDetail.new', 'Yeni'), icon: ICONS.statusNew, color: PROGRESS_COLORS.new },
            ].map((stat, index) => (
              <View
                key={stat.key}
                style={[styles.stat, index > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border }]}
              >
                <Text style={[styles.statValue, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {stat.key === 'total' ? stat.value : statText(stat.value)}
                </Text>
                <View style={styles.statLabelRow}>
                  <PhosphorIcon icon={stat.icon} size={12} color={stat.color} />
                  <Text style={[styles.statLabel, { color: colors.muted }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{stat.label}</Text>
                </View>
              </View>
            ))}
          </View>
        </EntranceBlock>

        {/* Study modes: each opens the chapter sheet */}
        <EntranceBlock anim={cardsAnim} translateYFrom={24} style={styles.section}>
          <TouchableOpacity
            ref={tutorialStartRef}
            style={styles.modePrimary}
            activeOpacity={0.85}
            onPress={() => openModeSheet(STUDY_MODES.swipe)}
          >
            <LinearGradient
              colors={['#F98A21', '#FF6B35']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.modePrimaryGradient}
            >
              <View style={styles.modePrimaryIcon}>
                <PhosphorIcon icon={ICONS.play} size={22} color="#fff" />
              </View>
              <View style={styles.modeTextWrap}>
                <Text style={styles.modePrimaryTitle} numberOfLines={1}>{modeTitles[STUDY_MODES.swipe]}</Text>
                <Text style={styles.modePrimaryDesc} numberOfLines={1}>{selectedChapterText}</Text>
              </View>
              <PhosphorIcon icon={ICONS.chevronRight} size={18} color="rgba(255,255,255,0.9)" />
            </LinearGradient>
          </TouchableOpacity>

          {/* Test / Listen: practice only, one card with two rows */}
          <View
            ref={tutorialModesRef}
            collapsable={false}
            style={[styles.menuCard, styles.modesCard, { backgroundColor: colors.cardBackground }]}
          >
            {[
              { mode: STUDY_MODES.quiz, icon: ICONS.quiz, desc: t('deckDetail.modeQuizDesc', 'Doğru cevabı 4 şıktan bul') },
              { mode: STUDY_MODES.match, icon: ICONS.match, desc: t('deckDetail.modeMatchDesc', 'Soruları cevaplarıyla eşleştir') },
            ].map((item, index) => (
              <React.Fragment key={item.mode}>
                {index > 0 ? <View style={[styles.menuDivider, { backgroundColor: colors.border }]} /> : null}
                <TouchableOpacity
                  style={styles.menuRow}
                  activeOpacity={0.7}
                  onPress={() => openModeSheet(item.mode)}
                >
                  {/* Games: solid orange tile, like the app's other orange actions */}
                  <LinearGradient colors={['#F98A21', '#FF6B35']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.menuIcon}>
                    <PhosphorIcon icon={item.icon} size={18} color="#fff" />
                  </LinearGradient>
                  <View style={styles.modeTextWrap}>
                    <Text style={[styles.menuTitle, { color: colors.text }]} numberOfLines={1}>{modeTitles[item.mode]}</Text>
                    <Text style={[styles.modeRowDesc, { color: colors.muted }]} numberOfLines={1}>
                      {gamesEnabled ? item.desc : t('deckDetail.modeNeedsCards', 'En az 4 kart gerekir')}
                    </Text>
                  </View>
                  <PhosphorIcon icon={ICONS.chevronRight} size={16} color={colors.muted} />
                </TouchableOpacity>
              </React.Fragment>
            ))}
          </View>
        </EntranceBlock>

        {/* Cards / chapters */}
        <EntranceBlock
          anim={cardsAnim}
          translateYFrom={24}
          style={[styles.menuCard, styles.menuCardSpaced, { backgroundColor: colors.cardBackground }]}
        >
          <TouchableOpacity
            ref={tutorialCardsRef}
            style={styles.menuRow}
            onPress={() => navigation.navigate('DeckCards', { deck })}
            activeOpacity={0.7}
          >
            <View style={[styles.menuIcon, { backgroundColor: PROGRESS_COLORS.new }]}>
              <PhosphorIcon icon={ICONS.stack} size={18} color="#fff" />
            </View>
            <Text style={[styles.menuTitle, { color: colors.text }]} numberOfLines={1}>{t('deckDetail.cards', 'Kartlar')}</Text>
            <Text style={[styles.menuCount, { color: colors.muted }]}>{deckStats.total}</Text>
            <PhosphorIcon icon={ICONS.chevronRight} size={16} color={colors.muted} />
          </TouchableOpacity>

          <View style={[styles.menuDivider, { backgroundColor: colors.border }]} />

          <TouchableOpacity
            ref={tutorialChaptersRef}
            style={styles.menuRow}
            onPress={() => navigation.navigate('Chapters', { deck })}
            activeOpacity={0.7}
          >
            <View style={[styles.menuIcon, { backgroundColor: PROGRESS_COLORS.new }]}>
              <PhosphorIcon icon={ICONS.chapter} size={18} color="#fff" />
            </View>
            <Text style={[styles.menuTitle, { color: colors.text }]} numberOfLines={1}>{t('deckDetail.chapters', 'Bölümler')}</Text>
            <Text style={[styles.menuCount, { color: colors.muted }]}>{chapters.length}</Text>
            <PhosphorIcon icon={ICONS.chevronRight} size={16} color={colors.muted} />
          </TouchableOpacity>
        </EntranceBlock>

      </Animated.ScrollView>

      {/* Behind the transparent header once the hero has scrolled away */}
      <Animated.View
        pointerEvents="none"
        style={[styles.collapsedBar, { height: headerHeight, opacity: collapsedOpacity }]}
      >
        <LinearGradient
          colors={heroGradientColors}
          start={HERO_GRADIENT_START}
          end={HERO_GRADIENT_END}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.collapsedBarTitleWrap, { paddingTop: insets.top }]}>
          <Text numberOfLines={1} style={styles.headerTitle}>
            {deck?.name}
          </Text>
        </View>
      </Animated.View>

      {showAddCardFab && (
        <>
          <AnimatedPressable
            accessibilityRole="button"
            accessibilityLabel={t('deckDetail.addCard', 'Kart Ekle')}
            style={[
              styles.addCardFab,
              addCardFabAnimatedStyle,
              { bottom: insets.bottom + 24, zIndex: 3 },
            ]}
            onPressIn={() => {
              addCardFabPressed.value = 1;
            }}
            onPressOut={() => {
              addCardFabPressed.value = 0;
            }}
            onPress={handleAddCard}
          >
            {/* measured by the deck tutorial */}
            <View ref={tutorialFabRef} collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill} />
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
        </>
      )}

      {isFocused && deckTutorial && deckTutorialStep >= 0 && deckTutorialSteps.length > 0 ? (
        <SwipeTutorialOverlay
          steps={deckTutorialSteps}
          stepIndex={Math.min(deckTutorialStep, deckTutorialSteps.length - 1)}
          onStepChange={handleDeckTutorialStepChange}
          onComplete={completeDeckTutorial}
          targetLayouts={deckTutorialLayouts}
          colors={colors}
        />
      ) : null}

      <BottomSheetModal
        ref={chapterSheetModalRef}
        index={0}
        onChange={(idx) => {
          if (idx === -1) {
            if (canApplyDetailState()) {
              setChapterSheetVisible(false);
            }
            // Fully closed now (iOS: after the closing animation; Android: after hide()).
            flushPendingStart();
          }
        }}
        backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
        enablePanDownToClose
      >
        <View style={{ maxHeight: Math.round(screenHeight * 0.75) }}>
        <ChapterSheetHeader
          title={modeTitles[sheetMode]}
          subtitle={t('deckDetail.selectChapterTitle', 'Bölüm seç')}
          onClose={() => setChapterSheetVisible(false)}
          colors={colors}
          t={t}
        />

        <BottomSheetFlatList
          data={[ACTION_CHAPTER, ...chapters]}
          keyExtractor={(item) => String(item.id)}
          showsVerticalScrollIndicator={false}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews={true}
          contentContainerStyle={styles.chapterSheetList}
          style={{ flexGrow: 0, flexShrink: 1 }}
          renderItem={({ item, index }) => {
            const isAction = item.id === 'action';
            const stats = isAction ? deckStats : (chapterProgressMap.get(item.id) || null);
            // Games need 4 cards in the chosen part (checked once the counts are in).
            const tooSmall = sheetMode !== STUDY_MODES.swipe && stats != null && stats.total < GAME_MIN_CARDS;
            return (
              <ChapterRow
                title={isAction ? t('deckDetail.action', 'Tüm kartlar') : `${t('chapters.chapter', 'Bölüm')} ${item.ordinal}`}
                badge={isAction ? null : item.ordinal}
                icon={isAction ? ICONS.stack : null}
                accent={isAction}
                stats={stats}
                selected={selectedChapter?.id === item.id}
                disabled={tooSmall}
                note={tooSmall ? t('deckDetail.modeNeedsCards', 'En az 4 kart gerekir') : null}
                onPress={() => {
                  // One start per pick: another tap while the sheet closes does nothing.
                  if (pendingStartRef.current) return;
                  handleChapterSelect(item);
                  pendingStartRef.current = { mode: sheetMode, chapter: item };
                  // The swipe session's requests go out now, while the sheet closes.
                  if (sheetMode === STUDY_MODES.swipe) {
                    prefetchSwipeStart({ userId, deckId: deck.id, chapter: swipeChapterParam(item) });
                  }
                  // Close first (the effect on chapterSheetVisible calls dismiss()
                  // once); the mode starts in onChange(-1) above.
                  setChapterSheetVisible(false);
                  pendingStartTimerRef.current = setTimeout(flushPendingStart, PENDING_START_FALLBACK_MS);
                }}
                first={index === 0}
                last={index === chapters.length}
                colors={colors}
                t={t}
              />
            );
          }}
        />
        </View>
      </BottomSheetModal>

      <CardDetailSheet
        card={sharedCard}
        deck={sheetDeck}
        visible={sharedCardVisible}
        onDismiss={() => setSharedCardVisible(false)}
        isFavorite={sharedCardFavorite}
        onToggleFavorite={handleToggleSharedCardFavorite}
        onReport={isDeckOwner ? undefined : openReportSharedCardModal}
        onEdit={isDeckOwner && !isShared ? handleEditSharedCard : undefined}
        onDelete={isDeckOwner && !isShared ? handleDeleteSharedCard : undefined}
        showCreatedAt={isDeckOwner}
      />

      <SharePosterPreview
        visible={deckPosterVisible}
        kind="deck"
        deck={sheetDeck}
        cardCount={progressLoading ? deck?.card_count : deckStats.total}
        chapterCount={chapters.length}
        presentation="modal"
        onClose={() => setDeckPosterVisible(false)}
        onError={(err) => {
          console.error('Deck image share error:', err?.message || err);
          showError(t('share.shareError', 'Paylaşım başlatılamadı'));
        }}
      />

      <ReportModal
        visible={reportModalVisible && isFocused}
        onClose={() => setReportModalVisible(false)}
        reportType={reportModalType}
        alreadyReportedCodes={reportModalAlreadyCodes}
        onSubmit={handleReportModalSubmit}
      />

      {/* Deck tutorial measures against this. Kept last: iOS finds the scroll
          view for the nav bar's scroll-edge effect through the first children. */}
      <View ref={tutorialRootRef} collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loaderContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorText: {
    fontSize: fontSizes.body,
    textAlign: 'center',
    marginTop: 20,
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
  // Hero
  heroGradient: {
    paddingBottom: 28,
    paddingHorizontal: 24,
    borderBottomLeftRadius: HERO_RADIUS,
    borderBottomRightRadius: HERO_RADIUS,
    overflow: 'hidden',
  },
  heroDecor: {
    ...StyleSheet.absoluteFillObject,
  },
  // Category watermark: tilted like the cards' icon, ~45% off the right
  // edge, a little below the centre.
  heroDecorIcon: {
    position: 'absolute',
    width: HERO_ICON_SIZE,
    height: HERO_ICON_SIZE,
    right: -HERO_ICON_SIZE * 0.45,
    top: '50%',
    marginTop: -HERO_ICON_SIZE / 2 + 30,
    transform: [{ rotate: '-10deg' }],
  },
  heroTitle: {
    ...typography.styles.title1,
    color: '#fff',
    letterSpacing: -0.5,
    lineHeight: 32,
  },
  heroSubtitle: {
    ...typography.styles.title3,
    color: 'rgba(255,255,255,0.85)',
    lineHeight: 24,
    marginTop: 4,
  },
  heroDescWrap: {
    marginTop: 10,
  },
  heroDesc: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: fontSizes.subhead,
    fontFamily: fonts.regular,
    lineHeight: 20,
  },
  heroExpandButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingVertical: 4,
    marginTop: 2,
  },
  heroExpandButtonText: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: fontSizes.footnote,
    fontFamily: fonts.semibold,
  },
  // Creator chip on the left, shared badge on the right.
  creatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 16,
  },
  creatorChipSlot: {
    flexShrink: 1,
  },
  badges: {
    flexDirection: 'row',
    gap: 8,
    marginLeft: 'auto',
  },
  // Same look as the creator chip, icon only.
  sharedBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  creatorChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.18)',
    // the whole username shows; a very long one wraps instead of cutting
    flexShrink: 1,
  },
  creatorAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
  },
  creatorName: {
    flexShrink: 1,
    color: '#fff',
    fontSize: fontSizes.footnote,
    fontFamily: fonts.semibold,
  },
  // Same size as the icon: the iOS 26 bar draws its glass capsule around this.
  headerMenuHost: {
    width: 24,
    height: 24,
  },
  headerMenuTrigger: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#fff',
    fontFamily: fonts.semibold,
    fontSize: fontSizes.bodyLarge,
  },
  // In the hero's colours behind the transparent header (bottom corners like the hero).
  collapsedBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderBottomLeftRadius: HERO_RADIUS,
    borderBottomRightRadius: HERO_RADIUS,
    overflow: 'hidden',
    zIndex: 2,
  },
  collapsedBarTitleWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 104,
  },

  section: {
    marginHorizontal: SIDE_PADDING,
    marginTop: 20,
  },

  // Progress
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginBottom: 10,
  },
  progressPercent: {
    fontSize: fontSizes.title2,
    fontFamily: fonts.bold,
  },
  progressPercentLabel: {
    fontSize: fontSizes.body,
    fontFamily: fonts.medium,
  },
  progressTrack: {
    flexDirection: 'row',
    height: 12,
    borderRadius: 6,
    gap: 3,
    overflow: 'hidden',
  },
  progressSegment: {
    borderRadius: 6,
  },
  statsRow: {
    flexDirection: 'row',
    marginTop: 12,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  stat: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  statValue: {
    fontSize: fontSizes.title3,
    fontFamily: fonts.bold,
  },
  statLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  statLabel: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
  },

  // Study modes
  modePrimary: {
    borderRadius: 26,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: '#F98A21', // solid base under the gradient
  },
  modePrimaryGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 16,
    gap: 12,
  },
  modePrimaryIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTextWrap: {
    flex: 1,
  },
  modePrimaryTitle: {
    color: '#fff',
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
  },
  modePrimaryDesc: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: fontSizes.footnote,
    fontFamily: fonts.medium,
    marginTop: 2,
  },
  modesCard: {
    marginTop: 12,
  },
  modeRowDesc: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
    marginTop: 2,
  },

  // Cards like Profile's menu card: no border, continuous corners
  menuCard: {
    borderRadius: 26,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  menuCardSpaced: {
    marginHorizontal: SIDE_PADDING,
    marginTop: 16,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 12,
  },
  menuIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTitle: {
    flexShrink: 1,
    fontSize: fontSizes.body,
    fontFamily: fonts.semibold,
  },
  menuCount: {
    marginLeft: 'auto',
    fontSize: fontSizes.subhead,
    fontFamily: fonts.medium,
  },
  menuDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 64,
  },
  chapterSheetList: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 24,
  },
});
