import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, Platform, Pressable, Animated, RefreshControl } from 'react-native';
import { Image } from '../../components/ui/AppImage';
import { Text, MAX_FONT_SIZE_MULTIPLIER } from '../../components/ui/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHeaderHeight } from '@react-navigation/elements';
import { useTheme } from '../../theme/theme';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { Alert, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { getDeckById, getDeckLanguages } from '../../services/DeckService';
import { getAllCardsForDeck } from '../../services/CardService';
import { getFavoriteDeckIds, getFavoriteCardIds } from '../../services/FavoriteService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslation } from 'react-i18next';
import CircularProgress from '../../components/ui/CircularProgress';
import { useAuth } from '../../contexts/AuthContext';
import { listChapters, getDeckChaptersProgressRpc } from '../../services/ChapterService';
import { deleteDeck, updateDeckShare, insertDeckStats } from '../../services/DeckService';
import { getDeckProgressCounts, peekDeckProgressCounts } from '../../services/CardService';
import { addFavoriteDeck, removeFavoriteDeck } from '../../services/FavoriteService';
import * as BlockService from '../../services/BlockService';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import ReportModal from '../../components/modals/ReportModal';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { MenuView } from '@expo/ui/community/menu';
import { triggerHaptic } from '../../lib/hapticManager';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal, BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import Reanimated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import HeroPullBackdrop from '../../components/layout/HeroPullBackdrop';
import { useListBottomInset } from '../../components/ui/TabBarInset';
import { getCategoryIcon, ICONS } from '../../theme/icons';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import SwipeTutorialOverlay from '../../components/layout/SwipeTutorialOverlay';

// First-run guide of the deck page: one for the deck's owner, one for decks
// made by others. Each is shown once (its own flag).
const DECK_TUTORIAL_KEYS = {
  owner: 'knowia_seen_deck_tutorial_owner',
  visitor: 'knowia_seen_deck_tutorial_visitor',
};
// Targets inside the scroll view: scrolled into view before they are framed.
const DECK_TUTORIAL_SCROLL_TARGETS = new Set(['study', 'start', 'modes', 'cards', 'chapters']);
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
const HERO_ICON_SIZE = 240;
// Hero bottom corners, same as Home's and the deck lists' heroes.
const HERO_RADIUS = 36;
const SIDE_PADDING = 16;
// Study modes on this page. Picking one opens the chapter sheet; picking a
// chapter starts it. Test and listen are practice only (no progress).
const STUDY_MODES = { swipe: 'swipe', quiz: 'quiz', match: 'match' };
// Both games need at least 4 cards (a question has 3 wrong answers from other cards).
const GAME_MIN_CARDS = 4;
const PROGRESS_COLORS = { learned: '#27AE60', learning: '#F98A21', new: '#4DA3FF' };
// Bar segments: a light-to-base gradient of each status colour.
const PROGRESS_GRADIENTS = {
  learned: ['#3DD68C', '#27AE60'],
  learning: ['#FFB25E', '#F98A21'],
  new: ['#86C8FF', '#4DA3FF'],
};

const AnimatedPressable = Reanimated.createAnimatedComponent(Pressable);

/** Çıkış animasyonunda opacity/transform sabitlenir; bileşen tipi değişmez (ScrollView remount flash'ı önlenir) */
function EntranceBlock({ anim, style, children, scaleFrom, translateYFrom = 0, opacityOnly = false }) {
  const isFocused = useIsFocused();

  if (!isFocused) {
    return (
      <Animated.View style={[style, { opacity: 1 }]}>
        {children}
      </Animated.View>
    );
  }

  const animatedStyle = { opacity: anim };
  if (!opacityOnly) {
    const transform = [];
    if (scaleFrom != null) {
      transform.push({
        scale: anim.interpolate({ inputRange: [0, 1], outputRange: [scaleFrom, 1] }),
      });
    }
    if (translateYFrom) {
      transform.push({
        translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [translateYFrom, 0] }),
      });
    }
    if (transform.length > 0) {
      animatedStyle.transform = transform;
    }
  }
  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}

export default function DeckDetailScreen({ route, navigation }) {

  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const listBottomInset = useListBottomInset();
  const [deck, setDeck] = useState(() => route.params?.deck);
  const { colors } = useTheme();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const isFocused = useIsFocused();
  // Favori durumunu route.params'dan al (eğer varsa), yoksa false
  const [isFavorite, setIsFavorite] = useState(deck?.is_favorite || false);
  const [favLoading, setFavLoading] = useState(false);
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
  const [progress, setProgress] = useState(() => (peekedStats?.total ? peekedStats.learned / peekedStats.total : 0));
  const [progressLoading, setProgressLoading] = useState(!peekedStats);
  const [learnedCardsCount, setLearnedCardsCount] = useState(peekedStats?.learned || 0);
  const [deckStats, setDeckStats] = useState(peekedStats || { total: deck?.card_count || 0, learned: 0, learning: 0, new: 0 });
  const statText = (value) => (progressLoading ? '–' : value);
  const [cards, setCards] = useState([]);
  const [search, setSearch] = useState('');
  const [filteredCards, setFilteredCards] = useState([]);
  const [favoriteCards, setFavoriteCards] = useState([]);
  const [cardSort, setCardSort] = useState('original'); // 'original', 'az', 'fav'
  const [originalCards, setOriginalCards] = useState([]);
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
  // Başlangıçta session varsa ve kullanıcı deste sahibi ise true yap
  const [shareComponentVisible, setShareComponentVisible] = useState(
    initialUserId ? deck?.user_id === initialUserId : false
  );
  const [isShared, setIsShared] = useState(deck?.is_shared || false);
  const [shareLoading, setShareLoading] = useState(false);
  const [categoryInfo, setCategoryInfo] = useState(deck?.categories || null);
  const { t } = useTranslation();
  const { showSuccess, showError } = useSnackbarHelpers();
  const [chapters, setChapters] = useState([]);
  const [chapterProgressMap, setChapterProgressMap] = useState(new Map());
  const [decksLanguages, setDecksLanguages] = useState([]);
  // "Aksiyon" özel bölümü - tüm kartları gösterir
  const ACTION_CHAPTER = { id: 'action', name: 'Aksiyon', ordinal: null };
  const [selectedChapter, setSelectedChapter] = useState(null);
  const [chapterSheetVisible, setChapterSheetVisible] = useState(false);
  const [chapterProgressLoading, setChapterProgressLoading] = useState(false);
  const [chapterProgressLoadedCount, setChapterProgressLoadedCount] = useState(0);
  const chapterProgressLoadedRef = useRef(false);
  const chapterProgressJobRef = useRef(0);
  /** Aynı anda iki fetch (prefetch + sheet açılışı) çakışmasın */
  const chapterProgressPromiseRef = useRef(null);
  /** onRefresh gibi üstte tanımlı callback'ler güncel fetchChapterProgress'e erişsin */
  const fetchChapterProgressRef = useRef(async () => { });
  const chapterSheetModalRef = useRef(null);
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
  // native scroll offset.
  const [heroSize, setHeroSize] = useState(null);
  const onHeroLayout = useCallback((e) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setHeroSize((prev) => (prev && Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5 ? prev : { w, h }));
  }, []);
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
  const tutorialMenuRef = useRef(null);
  const [deckTutorial, setDeckTutorial] = useState(null); // 'owner' | 'visitor' | null
  const [deckTutorialStep, setDeckTutorialStep] = useState(0);
  const [deckTutorialLayouts, setDeckTutorialLayouts] = useState({});
  const deckTutorialStepRef = useRef(0);
  const deckTutorialCheckedRef = useRef(false);
  const deckTutorialBusyRef = useRef(false);
  const addCardFabPressed = useSharedValue(0);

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

  // Initial deck verisi için is_admin_created kontrolü
  useEffect(() => {
    if (deck?.is_admin_created && deck?.profiles) {
      setDeck((prev) => {
        if (!prev?.profiles) return prev;
        return {
          ...prev,
          profiles: { ...prev.profiles, username: 'Knowia', image_url: null },
        };
      });
    }
  }, []); // Sadece mount'ta çalış

  if (!deck) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <Text style={[styles.errorText, typography.styles.body, { color: colors.error }]}>{t('deckDetail.errorMessage', 'Deste bilgisi bulunamadı.')}</Text>
      </SafeAreaView>
    );
  }

  // Cache'den progress'i yükle (hızlı gösterim için)
  const loadCachedProgress = async () => {
    try {
      const storageKey = `deck_progress_${deck.id}_${session?.user?.id || 'guest'}`;
      const cached = await AsyncStorage.getItem(storageKey);
      if (cached) {
        const cachedData = JSON.parse(cached);
        // Cache'deki veri çok eski değilse (1 saat içindeyse) kullan
        const cacheAge = Date.now() - (cachedData.timestamp || 0);
        if (cacheAge < 3600000) { // 1 saat
          if (!canApplyDetailState()) return false;
          setProgress(cachedData.progress || 0);
          setLearnedCardsCount(cachedData.learned || 0);
          setDeckStats(cachedData.stats || { total: deck.card_count || 0, learned: 0, learning: 0, new: deck.card_count || 0 });
          setProgressLoading(false); // Cache'den geldi, loading'i kapat
          return true; // Cache kullanıldı
        }
      }
    } catch (e) {
      console.error('Error loading cached progress:', e);
    }
    return false; // Cache kullanılmadı
  };

  const fetchProgress = async (useCache = true) => {
    // Önce cache'den yükle (eğer isteniyorsa)
    if (useCache) {
      const cacheUsed = await loadCachedProgress();
      if (cacheUsed) {
        // Cache kullanıldı, arka planda güncel veriyi çek (loading gösterme)
        // setTimeout ile biraz geciktir ki cache önce görünsün
        setTimeout(() => {
          if (canApplyDetailState()) {
            fetchProgressFromAPI(false);
          }
        }, 100);
        return;
      }
    }

    // Cache yoksa veya kullanılmıyorsa direkt API'den çek
    await fetchProgressFromAPI(true);
  };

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

      const calculatedProgress = stats.total > 0 ? stats.learned / stats.total : 0;

      setProgress(calculatedProgress);
      setLearnedCardsCount(stats.learned);
      setDeckStats(stats);

      try {
        const storageKey = `deck_progress_${deck.id}_${userId}`;
        await AsyncStorage.setItem(storageKey, JSON.stringify({
          progress: calculatedProgress,
          learned: stats.learned,
          stats,
          timestamp: Date.now()
        }));
      } catch (cacheError) {
        console.error('Error caching progress:', cacheError);
      }

      if (showLoading) {
        setProgressLoading(false);
      }
    } catch (e) {
      if (!canApplyDetailState()) {
        if (showLoading) setProgressLoading(false);
        return;
      }
      console.error('Progress fetch error:', e);
      setProgress(0);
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
        } catch (e) {
          if (!canApplyDetailState()) return;
          setIsFavorite(false);
        }
      };
      fetchFavoriteStatus();
    }
  }, [deck?.is_favorite, deck?.id, session?.user?.id]);

  // Progress'i hemen yüklemeye başla (deck varsa) - Cache'den önce yükle
  useEffect(() => {
    if (deck?.id) {
      // Cache'den hızlıca yükle, sonra API'den güncelle
      // known totals are already on screen: refresh them silently
      if (peekedStats) fetchProgressFromAPI(false);
      else fetchProgress(true); // useCache = true
    }
  }, [deck?.id, session?.user?.id]); // deck.id ve session değiştiğinde tekrar yükle

  // Sayfa focus olduğunda progress ve deck verisini güncelle (useFocusEffect + isActive:
  // geri tuşuyla çıkış sırasında tamamlanan API cevapları setState / params mutasyonu yapmasın;
  // ara ara DeckDetail'in bir anlığına yeniden görünmesine yol açabiliyordu.)
  useFocusEffect(
    useCallback(() => {
      let isActive = true;

      const run = async () => {
        await fetchProgressFromAPI(false);
        if (!isActive || !canApplyDetailState()) return;

        try {
          const [freshDeck, favIds] = await Promise.all([
            getDeckById(deck.id),
            userId ? getFavoriteDeckIds(userId) : Promise.resolve([]),
          ]);
          if (!isActive || !canApplyDetailState()) return;
          const isFav = userId ? favIds.includes(deck.id) : false;
          if (freshDeck) {
            if (freshDeck.is_admin_created && freshDeck.profiles) {
              freshDeck.profiles = { ...freshDeck.profiles, username: 'Knowia', image_url: null };
            }
            freshDeck.is_favorite = isFav;
            setDeck(freshDeck);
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
      const [deckData, favDeckIds, langIds] = await Promise.all([
        getDeckById(deck.id, true),
        uid ? getFavoriteDeckIds(uid, true) : Promise.resolve([]),
        getDeckLanguages(deck.id),
      ]);

      if (deckData) {
        if (deckData.is_admin_created && deckData.profiles) {
          deckData.profiles = { ...deckData.profiles, username: 'Knowia', image_url: null };
        }
        if (canApplyDetailState()) {
          setDeck(deckData);
          setCategoryInfo(deckData.categories);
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

      // DİKKAT: getAllCardsForDeck silindi. 2800 kartlık yük kalktı!

    } catch (e) {
      console.error('DeckDetail refresh error:', e);
    } finally {
      if (canApplyDetailState()) {
        setRefreshing(false);
      }
    }
  }, [deck?.id, userId, chapters.length, canApplyDetailState]);

  useEffect(() => {
    if (!search.trim()) {
      setFilteredCards(cards);
    } else {
      const s = search.trim().toLowerCase();
      setFilteredCards(
        cards.filter(
          c => (c.question && c.question.toLowerCase().includes(s)) || (c.answer && c.answer.toLowerCase().includes(s))
        )
      );
    }
  }, [search, cards]);

  useEffect(() => {
    const fetchFavoriteCards = async () => {
      if (!userId) {
        if (canApplyDetailState()) setFavoriteCards([]);
        return;
      }
      try {
        const ids = await getFavoriteCardIds(userId);
        if (!canApplyDetailState()) return;
        setFavoriteCards(ids);
      } catch (e) {
        if (!canApplyDetailState()) return;
        setFavoriteCards([]);
      }
    };
    fetchFavoriteCards();
  }, [deck.id, userId, canApplyDetailState]);

  useEffect(() => {
    setFilteredCards(sortCards(cardSort, cards));
  }, [cardSort, cards, originalCards, favoriteCards]);

  // Session değiştiğinde kontrol et (AuthContext'ten gelen session)
  useEffect(() => {
    const userId = session?.user?.id || null;
    setCurrentUserId(userId);

    // Eğer kullanıcı deste sahibi ise share component'i göster, değilse gizle
    if (userId && deck?.user_id === userId) {
      setShareComponentVisible(true);
    } else {
      setShareComponentVisible(false);
    }
  }, [session, deck?.user_id]);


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
    setChapterProgressLoadedCount(0);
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
        fetchChapterProgressRef.current?.(false, { silent: true });
      });
      return () => cancelAnimationFrame(raf);
    }, [fetchChapters])
  );

  const fetchChapterProgress = useCallback(async (force = false, options = {}) => {
    const { silent = false } = options;
    if (!currentUserId || chapters.length === 0) return;
    if (!force && chapterProgressLoadedRef.current) return;
    if (!force && chapterProgressPromiseRef.current) {
      return chapterProgressPromiseRef.current;
    }
    if (force) {
      chapterProgressPromiseRef.current = null;
    }

    const jobId = ++chapterProgressJobRef.current;
    if (!silent && canApplyDetailState()) {
      setChapterProgressLoading(true);
    }
    if (force && canApplyDetailState()) {
      setChapterProgressMap(new Map());
      setChapterProgressLoadedCount(0);
      chapterProgressLoadedRef.current = false;
    }

    let p;
    p = (async () => {
      try {
        const progressMap = await getDeckChaptersProgressRpc(deck.id, currentUserId, force);
        if (!canApplyDetailState() || chapterProgressJobRef.current !== jobId) return;
        setChapterProgressMap(progressMap);
        setChapterProgressLoadedCount(chapters.length);
        chapterProgressLoadedRef.current = true;
      } catch (e) {
        console.error('Error fetching chapter progress:', e);
      } finally {
        if (!silent && canApplyDetailState() && chapterProgressJobRef.current === jobId) {
          setChapterProgressLoading(false);
        }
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
      try {
        if (userId) {
          await insertDeckStats(deck.id, userId);
        }
      } catch (error) {
        console.log('Deck stats log error:', error);
      }
      const chapterParam = chapter?.id === 'action' ? undefined : chapter;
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

  // A mode opens the chapter sheet (the last chapter picked stays marked).
  // Without chapters there is nothing to pick: it starts on the whole deck.
  const openModeSheet = useCallback((mode) => {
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
    if (selectedChapter?.id === 'action') return `${t('deckDetail.action', 'Aksiyon')} · ${allCards}`;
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
    } catch (e) {
      // 3. HATA DURUMU: İnternet koptuysa kalbi çaktırmadan eski haline geri çevir (Rollback)
      setIsFavorite(previousState);
    }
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
      Alert.alert(t('common.error', 'Error'), t('deckDetail.shareUpdateError', 'Sharing settings could not be updated'));
    } finally {
      setShareLoading(false);
    }
  };

  // From the ⋯ menu. Nothing changes until the user confirms.
  const handleToggleShare = (nextValue) => {
    if (shareLoading) return;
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
            } catch (e) {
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
      showError(e?.message || t('common.error'));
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
              showError(err?.message || t('common.error'));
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
      showError(e?.message || t('common.error'));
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
      showError(e?.message || t('common.error'));
    }
  };

  const handleReportModalSubmit = async (reasonCode, reasonText) => {
    if (!userId || !reportModalTargetId) return;
    try {
      if (reportModalType === 'user') {
        await BlockService.reportUser(userId, reportModalTargetId, reasonCode, reasonText);
      } else if (reportModalType === 'deck') {
        await BlockService.reportDeck(userId, reportModalTargetId, reasonCode, reasonText);
      }
      showSuccess(t('moderation.reportReceived'));
    } catch (e) {
      if (e?.code === '23505') showError(t('moderation.alreadyReported'));
      else showError(e?.message || t('common.error'));
      throw e;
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
    share: () => setTimeout(() => handleToggleShare(!isShared), 250),
    report: () => setTimeout(openReportDeckModal, 250),
    hide: handleHideDeck,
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

  // Header'a ikonları ekle
  React.useLayoutEffect(() => {
    if (!isFocused) return;
    navigation.setOptions({
      headerTitle: () => (
        <Animated.Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          style={[styles.headerTitle, { opacity: collapsedOpacity }]}
        >
          {deck?.name}
        </Animated.Text>
      ),
      headerTransparent: true,
      headerStyle: { backgroundColor: 'transparent' },
      headerShadowVisible: false,
      // iOS 26 draws a soft scroll-edge shadow under a transparent nav bar.
      // The hero already starts under the bar, so the band would split the
      // hero from the pull-to-refresh backdrop. Hide it at the top only.
      scrollEdgeEffects: { top: 'hidden', bottom: 'automatic', left: 'automatic', right: 'automatic' },
      headerTintColor: '#FFFFFF',
      title: '',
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

          <View ref={tutorialMenuRef} collapsable={false} style={{ width: 24, alignItems: 'center' }}>
            {currentUserId ? (
              <MenuView
                actions={
                  deck?.user_id === currentUserId
                    ? [
                        { id: 'edit', title: t('deckDetail.edit', 'Desteyi Düzenle'), image: 'pencil' },
                        isShared
                          ? { id: 'share', title: t('deckDetail.unshare', 'Paylaşımdan kaldır'), image: 'person.2.slash' }
                          : { id: 'share', title: t('deckDetail.shareWithCommunity', 'Toplulukta Paylaş'), image: 'person.2' },
                        { id: 'delete', title: t('deckDetail.deleteDeck', 'Desteyi Sil'), image: 'trash', attributes: { destructive: true } },
                      ]
                    : [
                        { id: 'report', title: t('moderation.reportDeck'), image: 'exclamationmark.bubble' },
                        { id: 'hide', title: t('moderation.hideDeck'), image: 'eye.slash', attributes: { destructive: true } },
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
  }, [navigation, colors.text, isFavorite, isShared, currentUserId, deck?.user_id, deck?.name, isFocused, t, collapsedOpacity]);

  const sortCards = (type, cardsList) => {
    if (type === 'az') {
      return [...cardsList].sort((a, b) => (a.question || '').localeCompare(b.question || '', 'tr'));
    } else if (type === 'fav') {
      return [...cardsList].filter(card => favoriteCards.includes(card.id));
    } else {
      return [...originalCards];
    }
  };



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
        {
          target: 'study', radius: 24, pad: 6, icon: ICONS.play,
          title: t('deckDetail.tutorial.startTitle', 'Çalışmaya başla'),
          description: t('deckDetail.tutorial.startOwnerDesc', 'Bir çalışma yoluna dokun ve bölümü seç. Kaydırarak çalış: kartlar tek tek gelir; çevir, bildiklerini sağa, tekrar etmek istediklerini sola kaydır. Test ve Dinle ile kendini sına.'),
        },
        {
          target: 'menu', radius: 22, pad: 8, icon: ICONS.edit,
          title: t('deckDetail.tutorial.menuOwnerTitle', 'Deste menüsü'),
          description: t('deckDetail.tutorial.menuOwnerDesc', 'Desteni buradan düzenleyebilir ya da silebilirsin.'),
        },
      ].filter(Boolean);
    }
    if (deckTutorial === 'visitor') {
      return [
        {
          target: 'start', radius: 24, pad: 6, icon: ICONS.play,
          title: t('deckDetail.tutorial.startTitle', 'Çalışmaya başla'),
          description: t('deckDetail.tutorial.startVisitorDesc', 'Buradan başlarsın: dokun ve bölümü seç. Kartlar tek tek gelir; çevir, bildiklerini sağa, tekrar etmek istediklerini sola kaydır.'),
        },
        {
          target: 'modes', radius: 24, pad: 6, icon: ICONS.quiz,
          title: t('deckDetail.tutorial.modesTitle', 'Test ve Dinle'),
          description: t('deckDetail.tutorial.modesDesc', 'Kendini sına: 4 şıktan doğru cevabı bul ya da soruyu dinleyip doğruyu seç. İlerlemeni etkilemez.'),
        },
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
      study: [tutorialStartRef, tutorialModesRef],
      start: [tutorialStartRef],
      modes: [tutorialModesRef],
      cards: [tutorialCardsRef],
      chapters: [tutorialChaptersRef],
      menu: [tutorialMenuRef],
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
    if (deckTutorialCheckedRef.current || progressLoading || !isFocused || !deck?.id) return;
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
  }, [progressLoading, isFocused, deck?.id, isDeckOwner]);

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
  return (
    <SafeAreaView edges={['left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
      <HeroPullBackdrop
        scrollY={scrollY}
        heroSize={heroSize}
        colors={heroGradientColors}
        start={HERO_GRADIENT_START}
        end={HERO_GRADIENT_END}
      />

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
            {/* Decor. Nothing touches the hero's top edge, so the
                pull-to-refresh stretch never reveals a clipped shape: the
                category watermark bleeds off the right edge, balanced by a
                circle bleeding off the bottom-left. */}
            <View style={styles.heroDecor} pointerEvents="none">
              <View style={styles.heroDecorIcon}>
                <PhosphorIcon icon={getCategoryIcon(categoryInfo?.sort_order)} size={HERO_ICON_SIZE} color="rgba(255,255,255,0.08)" />
              </View>
              <View style={[styles.heroDecorCircle, styles.heroDecorCircleSmall]} />
              <View style={[styles.heroDecorCircle, styles.heroDecorCircleBig]} />
            </View>

            <Text style={styles.heroTitle}>{deck.name}</Text>
            {deck.to_name ? <Text style={styles.heroSubtitle}>{deck.to_name}</Text> : null}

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
                    <Text style={styles.creatorName} numberOfLines={1}>
                      {deck.profiles?.username || t('common.user', 'Kullanıcı')}
                    </Text>
                    <PhosphorIcon icon={ICONS.dropdown} size={12} color="rgba(255,255,255,0.9)" />
                  </View>
                  <MenuView
                    actions={[
                      { id: 'reportUser', title: t('moderation.reportUser'), image: 'exclamationmark.bubble' },
                      { id: 'blockUser', title: t('moderation.blockUser'), image: 'hand.raised', attributes: { destructive: true } },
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
                  <Text style={styles.creatorName} numberOfLines={1}>
                    {deck.profiles?.username || t('common.user', 'Kullanıcı')}
                  </Text>
                </View>
              )
            )}
            {shareComponentVisible && isShared ? (
              <View
                style={styles.sharedBadge}
                accessible
                accessibilityLabel={t('deckDetail.sharedChip', 'Toplulukta')}
              >
                <PhosphorIcon icon={ICONS.community} size={16} color="#fff" />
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
          <View style={[styles.progressTrack, { backgroundColor: colors.progressBar || 'rgba(255,255,255,0.08)' }]}>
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
              { key: 'total', value: deckStats.total, label: t('deckDetail.cards', 'Kart'), dot: null },
              { key: 'learned', value: deckStats.learned, label: t('deckDetail.learned', 'Öğrenildi'), dot: PROGRESS_COLORS.learned },
              { key: 'learning', value: deckStats.learning, label: t('deckDetail.learning', 'Öğreniliyor'), dot: PROGRESS_COLORS.learning },
              { key: 'new', value: deckStats.new, label: t('deckDetail.new', 'Yeni'), dot: PROGRESS_COLORS.new },
            ].map((stat, index) => (
              <View
                key={stat.key}
                style={[styles.stat, index > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border }]}
              >
                <Text style={[styles.statValue, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {stat.key === 'total' ? stat.value : statText(stat.value)}
                </Text>
                <View style={styles.statLabelRow}>
                  {stat.dot ? <View style={[styles.statDot, { backgroundColor: stat.dot }]} /> : null}
                  <Text style={[styles.statLabel, { color: colors.muted }]} numberOfLines={1}>{stat.label}</Text>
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
          }
        }}
        backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
        enablePanDownToClose
      >
        <View style={{ maxHeight: Math.round(screenHeight * 0.75) }}>
        <View style={[styles.chapterSheetHeader, { borderBottomColor: colors.border }]}>
          <View style={styles.chapterSheetTitleWrap}>
            <Text style={[styles.chapterSheetTitle, { color: colors.cardQuestionText }]} numberOfLines={1}>
              {modeTitles[sheetMode]}
            </Text>
            <Text style={[styles.chapterSheetSubtitle, { color: colors.muted }]} numberOfLines={1}>
              {t('deckDetail.selectChapterTitle', 'Bölüm seç')}
            </Text>
          </View>
          <Text style={[styles.chapterSheetHeaderMeta, { color: colors.muted }]}>
            {chapterProgressLoading
              ? `${chapterProgressLoadedCount}/${chapters.length} ${t('common.loading', 'yükleniyor')}`
              : `${chapters.length} ${t('deckDetail.chaptersCount', 'bölüm')}`}
          </Text>
          <TouchableOpacity
            onPress={() => setChapterSheetVisible(false)}
            hitSlop={{ top: 12, right: 12, bottom: 12, left: 12 }}
            style={styles.chapterSheetCloseBtn}
          >
            <PhosphorIcon icon={ICONS.close} size={22} color={colors.muted} />
          </TouchableOpacity>
        </View>

        <BottomSheetFlatList
          data={[ACTION_CHAPTER, ...chapters]}
          keyExtractor={(item) => String(item.id)}
          showsVerticalScrollIndicator={false}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews={true}
          contentContainerStyle={[
            styles.chapterSheetList,
            { paddingBottom: 24 },
          ]}
          style={{ flexGrow: 0, flexShrink: 1 }}
            renderItem={({ item }) => {
            const isAction = item.id === 'action';
            const isSelected = selectedChapter?.id === item.id;
            const chapterProgress = isAction
              ? deckStats
              : (chapterProgressMap.get(item.id) || { total: 0, learned: 0, learning: 0, new: 0 });
            const hasProgress = isAction || chapterProgressMap.has(item.id);
            const chapterPct = chapterProgress.total > 0
              ? Math.round((chapterProgress.learned / chapterProgress.total) * 100)
              : 0;
            return (
              <TouchableOpacity
                style={[
                  styles.chapterSheetItem,
                  {
                    borderColor: isSelected ? colors.buttonColor : colors.border,
                    backgroundColor: isSelected ? colors.buttonColor + '16' : (colors.cardBackground || colors.background),
                  },
                ]}
                activeOpacity={0.78}
                onPress={async () => {
                  handleChapterSelect(item);
                  setChapterSheetVisible(false);
                  await startMode(sheetMode, item);
                }}
              >
                {isAction ? (
                  <LinearGradient colors={['#F98A21', '#FF6B35']} style={styles.chapterSheetIcon}>
                    <PhosphorIcon icon={ICONS.start} size={16} color="#fff" />
                  </LinearGradient>
                ) : (
                  <View style={styles.chapterSheetProgressBadge}>
                    <CircularProgress
                      progress={chapterProgress.total > 0 ? chapterProgress.learned / chapterProgress.total : 0}
                      size={34}
                      strokeWidth={4}
                      showText={false}
                      shouldAnimate={false}
                      fullCircle={true}
                    />
                    <View style={styles.fabChapterProgressTextContainer}>
                      <Text style={[styles.fabChapterProgressText, { color: colors.cardQuestionText }]}>
                        {chapterPct}
                      </Text>
                    </View>
                  </View>
                )}
                <View style={styles.chapterSheetItemTextWrap}>
                  <Text style={[styles.chapterSheetItemTitle, { color: colors.cardQuestionText }]}>
                    {isAction ? t('deckDetail.action', 'Aksiyon') : `${t('chapters.chapter', 'Bölüm')} ${item.ordinal}`}
                  </Text>
                  {!hasProgress && !isAction ? (
                    <Text style={[styles.chapterSheetItemMeta, { color: colors.muted }]}>
                      {t('common.loading', 'Yükleniyor...')}
                    </Text>
                  ) : (
                    <View style={styles.chapterSheetStatRow}>
                      <View style={styles.chapterSheetStatItem}>
                        <PhosphorIcon icon={ICONS.stack} size={13} color={colors.muted} />
                        <Text style={[styles.chapterSheetStatText, { color: colors.muted }]}>{chapterProgress.total || 0}</Text>
                      </View>
                      <View style={styles.chapterSheetStatItem}>
                        <PhosphorIcon icon={ICONS.statusNew} size={13} color={colors.muted} />
                        <Text style={[styles.chapterSheetStatText, { color: colors.muted }]}>{chapterProgress.new || 0}</Text>
                      </View>
                      <View style={styles.chapterSheetStatItem}>
                        <PhosphorIcon icon={ICONS.fire} size={13} color={colors.muted} />
                        <Text style={[styles.chapterSheetStatText, { color: colors.muted }]}>{chapterProgress.learning || 0}</Text>
                      </View>
                      <View style={styles.chapterSheetStatItem}>
                        <PhosphorIcon icon={ICONS.learned} size={13} color={colors.muted} />
                        <Text style={[styles.chapterSheetStatText, { color: colors.muted }]}>{chapterProgress.learned || 0}</Text>
                      </View>
                    </View>
                  )}
                </View>
              </TouchableOpacity>
            );
          }}
        />
        </View>
      </BottomSheetModal>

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
  // Category watermark: ~47% off the right edge, a little below the centre.
  heroDecorIcon: {
    position: 'absolute',
    width: HERO_ICON_SIZE,
    height: HERO_ICON_SIZE,
    right: -HERO_ICON_SIZE * 0.47,
    top: '50%',
    marginTop: -HERO_ICON_SIZE / 2 + 36,
  },
  heroDecorCircle: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  // Bottom-left counterweight to the watermark. The hero is short, so both
  // circles hug the bottom-left corner: the big one mostly below the edge.
  heroDecorCircleBig: {
    width: 110,
    height: 110,
    bottom: -66,
    left: -34,
  },
  // Small partner, right of the big one, just above the bottom edge.
  heroDecorCircleSmall: {
    width: 32,
    height: 32,
    bottom: 16,
    left: 84,
    backgroundColor: 'rgba(255,255,255,0.06)',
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
  // Same look as the creator chip, icon only.
  sharedBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    marginLeft: 'auto',
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  creatorChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.18)',
    maxWidth: '80%',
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
  statDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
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
  chapterSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  chapterSheetTitleWrap: {
    flex: 1,
  },
  chapterSheetTitle: {
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
  },
  chapterSheetSubtitle: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
    marginTop: 1,
  },
  chapterSheetHeaderMeta: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.semibold,
    marginRight: 10,
  },
  chapterSheetCloseBtn: {
    backgroundColor: 'rgba(150,150,150,0.1)',
    padding: 6,
    borderRadius: 99,
  },
  chapterSheetList: {
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 8,
  },
  chapterSheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  chapterSheetIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  chapterSheetProgressBadge: {
    width: 34,
    height: 34,
    marginRight: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chapterSheetItemTextWrap: {
    flex: 1,
  },
  chapterSheetItemTitle: {
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
    marginBottom: 1,
  },
  chapterSheetItemMeta: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
  },
  chapterSheetStatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 2,
  },
  chapterSheetStatItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  chapterSheetStatText: {
    fontSize: fontSizes.micro,
    fontFamily: fonts.semibold,
  },
  fabChapterProgressTextContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabChapterProgressText: {
    fontSize: fontSizes.micro,
    fontFamily: fonts.bold,
  },
});
