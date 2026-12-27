import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslation } from 'react-i18next';
import { Image } from '../../components/ui/AppImage';
import { Text } from '../../components/ui/AppText';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import CreateButton from '../../components/tools/CreateButton';
import { DeckCard } from '../../components/lists/DeckList';
import { DelayedSpinner } from '../../components/skeleton/DeckSkeleton';
import { getDecksByCategory, withKnowiaAuthor } from '../../services/DeckService';
import { addFavoriteDeck, getFavoriteDeckIds, getFavoriteDecks, removeFavoriteDeck } from '../../services/FavoriteService';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../theme/theme';
import { CARD_CORNER_LIGHT, getCategoryColors } from '../../theme/colors';
import { CATEGORY_ICONS, ICONS, getCategoryDecorIcon, getCategoryIcon } from '../../theme/icons';
import { fontSizes, fonts, lineHeights, typography } from '../../theme/typography';
import { spacing } from '../../theme/layout';
import { triggerHaptic } from '../../lib/hapticManager';

const SECTION_LIMIT = 10;
const TYPING_PAUSE_MS = 350;
const CARD_WIDTH = 142;
const CARD_HEIGHT = Math.round(CARD_WIDTH * 1.32);
const CARD_ICON = { verticalIconSize: 110 };
const MAX_RECENT = 5;
const SORT_ORDERS = Object.keys(CATEGORY_ICONS).map(Number);

const recentKey = (userId) => `recent_searches_${userId}`;
const readRecent = async (userId) => {
  try {
    const saved = JSON.parse(await AsyncStorage.getItem(recentKey(userId)));
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
};

/**
 * The three result rows. A deck shows up once: what is in the person's library
 * (own, studied or favourite) is left out of the other two.
 */
const searchDecks = async (userId, searchQuery, category) => {
  const options = { searchQuery, limit: SECTION_LIMIT, categorySortOrders: category ? [category] : [] };
  const paged = { ...options, includeHasMore: true };
  const answers = await Promise.allSettled([
    getDecksByCategory(userId, 'myDecks', options),
    getDecksByCategory(userId, 'inProgressDecks', options),
    getFavoriteDecks(userId, options),
    getDecksByCategory(userId, 'defaultDecks', paged),
    getDecksByCategory(userId, 'communityDecks', paged),
  ]);
  if (answers.every((a) => a.status === 'rejected')) throw answers[0].reason;
  const [mine, studied, favorites, ready, community] = answers.map((a) => (a.status === 'fulfilled' ? a.value : null));

  const library = new Map();
  for (const deck of mine || []) library.set(deck.id, { ...deck, variant: 'myDecks' });
  for (const deck of studied || []) {
    const own = library.get(deck.id);
    library.set(deck.id, own ? { ...own, deckProgress: deck.deckProgress } : { ...deck, variant: 'inProgress' });
  }
  for (const deck of favorites || []) if (!library.has(deck.id)) library.set(deck.id, { ...deck, variant: 'favorite' });
  const others = (page) => (page?.decks || []).filter((deck) => !library.has(deck.id)).map((deck) => ({ ...deck, variant: 'favorite' }));

  return [
    { key: 'library', decks: [...library.values()] },
    { key: 'defaultDecks', decks: others(ready), hasMore: Boolean(ready?.hasMore) },
    { key: 'communityDecks', decks: others(community), hasMore: Boolean(community?.hasMore) },
  ]
    .map((section) => ({ ...section, decks: section.decks.map(withKnowiaAuthor) }))
    .filter((section) => section.decks.length > 0);
};

const ResultRow = memo(function ResultRow({ title, allLabel, decks, favorites, colors, onAll, onPressDeck, onToggleFavorite }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={[typography.styles.title3, styles.sectionTitle, { color: colors.text }]} numberOfLines={1}>{title}</Text>
        {onAll ? (
          <Pressable onPress={onAll} hitSlop={12} accessibilityRole="button" style={({ pressed }) => [styles.all, pressed && styles.pressed]}>
            <Text style={[styles.allText, { color: colors.muted }]}>{allLabel}</Text>
            <PhosphorIcon icon={ICONS.chevronRight} size={13} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.cards}>
        {decks.map((deck) => {
          const sortOrder = deck.categories?.sort_order;
          return (
            <DeckCard
              key={deck.id}
              deck={deck}
              onPress={onPressDeck}
              onToggleFavorite={onToggleFavorite}
              isInitiallyFavorite={favorites.has(deck.id)}
              colors={colors}
              variant={deck.variant}
              compact
              gradientColors={getCategoryColors(colors, sortOrder)}
              categoryIcon={getCategoryDecorIcon(sortOrder)}
              cardStyle={styles.card}
              height={CARD_HEIGHT}
              iconDimensions={CARD_ICON}
            />
          );
        })}
      </ScrollView>
    </View>
  );
});

function CategoryTile({ sortOrder, label, colors, onPress }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      <LinearGradient colors={getCategoryColors(colors, sortOrder)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.tileFill}>
        <LinearGradient colors={CARD_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 0.7 }} style={StyleSheet.absoluteFill} />
        <PhosphorIcon icon={getCategoryIcon(sortOrder)} size={24} color="#fff" />
        <Text style={styles.tileText} numberOfLines={2}>{label}</Text>
      </LinearGradient>
    </Pressable>
  );
}

/**
 * The system's own search field in the native header. The navigator gives it to
 * the page from its first frame, so nothing moves in after the page has opened.
 */
const searchField = (t, colors, category) => ({
  placeholder: t('common.searchDeckPlaceholder', 'Deste ara...'),
  autoCapitalize: 'none',
  textColor: colors.text,
  // iOS
  placement: 'stacked',
  hideWhenScrolling: false,
  hideNavigationBar: false,
  tintColor: colors.buttonColor,
  // Android
  autoFocus: !category,
  hintTextColor: colors.muted,
  headerIconColor: colors.text,
  disableBackButtonOverride: true,
});
export const searchScreenOptions = (route, t, colors) => {
  const category = route.params?.category;
  return {
    title: category ? t(`categories.${category}`) : t('tabs.discover', 'Keşfet'),
    headerSearchBarOptions: searchField(t, colors, category),
  };
};

/**
 * Search in the whole app, opened from Keşfet. With nothing typed: the last
 * searches and the categories. With a `category` param: the decks of that
 * category, and the field searches within it.
 */
export default function SearchScreen({ route }) {
  const category = route.params?.category;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;

  const fieldRef = useRef(null);
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState(''); // what is searched: the query after a short pause
  const [sections, setSections] = useState(null); // null = no answer yet
  const [failed, setFailed] = useState(false);
  const [favorites, setFavorites] = useState(() => new Set());
  const [recent, setRecent] = useState([]);
  const typed = query.trim();
  const searching = Boolean(typed || category);

  useEffect(() => {
    if (!userId) return;
    readRecent(userId).then(setRecent);
    getFavoriteDeckIds(userId).then((ids) => setFavorites(new Set(ids))).catch(() => {});
  }, [userId]);

  useEffect(() => {
    if (!typed) {
      setTerm('');
      return undefined;
    }
    const timer = setTimeout(() => setTerm(typed), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    if (!userId || (!term && !category)) {
      setSections(null);
      return undefined;
    }
    let current = true;
    searchDecks(userId, term, category)
      .then((found) => {
        if (!current) return;
        setFailed(false);
        setSections(found);
      })
      .catch((error) => {
        console.error('Error searching decks:', error);
        if (!current) return;
        setFailed(true);
        setSections([]);
      });
    return () => { current = false; };
  }, [userId, term, category]);

  const saveRecent = useCallback((next) => {
    setRecent(next);
    if (userId) AsyncStorage.setItem(recentKey(userId), JSON.stringify(next)).catch(() => {});
  }, [userId]);
  // A search is kept once it was used: submitted, or a result was opened.
  const latest = useRef({});
  latest.current = { typed, recent, favorites };
  const remember = useCallback(() => {
    const { typed: text, recent: list } = latest.current;
    if (!text) return;
    const same = (other) => other.toLocaleLowerCase() === text.toLocaleLowerCase();
    saveRecent([text, ...list.filter((other) => !same(other))].slice(0, MAX_RECENT));
  }, [saveRecent]);

  const openDeck = useCallback((deck) => {
    remember();
    navigation.navigate('DeckDetail', { deck });
  }, [navigation, remember]);

  const toggleFavorite = useCallback(async (deckId) => {
    if (!userId) return;
    const wasFavorite = latest.current.favorites.has(deckId);
    const set = (on) => setFavorites((prev) => {
      const next = new Set(prev);
      if (on) next.add(deckId);
      else next.delete(deckId);
      return next;
    });
    set(!wasFavorite);
    try {
      await (wasFavorite ? removeFavoriteDeck : addFavoriteDeck)(userId, deckId);
    } catch (error) {
      console.error('Error toggling favorite:', error);
      set(wasFavorite);
    }
  }, [userId]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        ...searchField(t, colors, category),
        ref: fieldRef,
        onChangeText: (e) => setQuery(e.nativeEvent.text),
        onSearchButtonPress: remember,
        // iOS empties the field without telling onChangeText
        onCancelButtonPress: () => setQuery(''),
        onClose: () => setQuery(''),
      },
    });
  }, [navigation, t, colors, category, remember]);

  // iOS: the keyboard comes once the page is in place; together they slide twice.
  useEffect(() => {
    if (category || Platform.OS !== 'ios') return undefined;
    const unsubscribe = navigation.addListener('transitionEnd', (e) => {
      unsubscribe();
      if (!e.data?.closing) fieldRef.current?.focus();
    });
    return unsubscribe;
  }, [navigation, category]);

  const searchAgain = (text) => {
    fieldRef.current?.setText(text);
    setQuery(text);
  };

  const titles = useMemo(() => ({
    library: t('tabs.library', 'Kitaplığım'),
    defaultDecks: t('home.defaultDecks', 'Hazır Desteler'),
    communityDecks: t('home.communityDecks', 'Topluluk Desteleri'),
  }), [t]);
  const openAll = (key) => {
    remember();
    navigation.navigate('CategoryDeckList', {
      category: key,
      title: titles[key],
      initialSearch: typed,
      initialCategories: category ? [category] : [],
    });
  };
  const openCategory = (sortOrder) => {
    triggerHaptic('selection');
    navigation.push('Search', { category: sortOrder });
  };

  const renderStart = () => (
    <>
      {recent.length > 0 ? (
        <View style={styles.recent}>
          <View style={styles.sectionHead}>
            <Text style={[typography.styles.title3, styles.sectionTitle, { color: colors.text }]} numberOfLines={1}>{t('search.recent', 'Son aramalar')}</Text>
            <Pressable onPress={() => saveRecent([])} hitSlop={12} accessibilityRole="button" style={({ pressed }) => pressed && styles.pressed}>
              <Text style={[styles.allText, { color: colors.muted }]}>{t('common.clear', 'Temizle')}</Text>
            </Pressable>
          </View>
          {recent.map((text) => (
            <View key={text} style={styles.recentRow}>
              <Pressable onPress={() => searchAgain(text)} accessibilityRole="button" style={({ pressed }) => [styles.recentText, pressed && styles.pressed]}>
                <Text style={[typography.styles.body, { color: colors.text }]} numberOfLines={1}>{text}</Text>
              </Pressable>
              <Pressable
                onPress={() => saveRecent(recent.filter((other) => other !== text))}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`${t('common.delete', 'Sil')}: ${text}`}
                style={({ pressed }) => [styles.recentRemove, pressed && styles.pressed]}
              >
                <PhosphorIcon icon={ICONS.close} size={15} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.sectionHead}>
        <Text style={[typography.styles.title3, styles.sectionTitle, { color: colors.text }]} numberOfLines={1}>{t('search.categories', 'Kategoriler')}</Text>
      </View>
      <View style={styles.tiles}>
        {SORT_ORDERS.map((sortOrder) => (
          <CategoryTile key={sortOrder} sortOrder={sortOrder} label={t(`categories.${sortOrder}`)} colors={colors} onPress={() => openCategory(sortOrder)} />
        ))}
      </View>
    </>
  );

  const renderNothing = () => (
    <View style={styles.nothing}>
      <Image source={require('../../assets/images/mascot/think.webp')} style={styles.mascot} contentFit="contain" />
      <Text style={[typography.styles.title3, styles.center, { color: colors.text }]}>
        {failed ? t('common.error', 'Bir hata oluştu') : t('discover.noDecks', 'Deste Bulunamadı')}
      </Text>
      {failed ? null : (
        <>
          {typed ? (
            <Text style={[styles.nothingText, styles.center, { color: colors.muted }]}>
              {t('search.emptyText', 'Aradığını bulamadıysan kendi desteni oluşturabilirsin.')}
            </Text>
          ) : null}
          <CreateButton text={t('tabs.createDeck', 'Deste Oluştur')} onPress={() => navigation.navigate('CreateDeck')} style={styles.create} />
        </>
      )}
    </View>
  );

  const renderResults = () => {
    if (!sections) return <DelayedSpinner style={styles.spinner} />;
    if (!sections.length) return renderNothing();
    return sections.map(({ key, decks, hasMore }) => (
      <ResultRow
        key={key}
        title={titles[key]}
        allLabel={t('library.all', 'Tümü')}
        decks={decks}
        favorites={favorites}
        colors={colors}
        onAll={key !== 'library' && (hasMore || decks.length > 2) ? () => openAll(key) : null}
        onPressDeck={openDeck}
        onToggleFavorite={toggleFavorite}
      />
    ));
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: (Platform.OS === 'ios' ? 0 : insets.bottom) + spacing.xl }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      onScrollBeginDrag={Keyboard.dismiss}
      showsVerticalScrollIndicator={false}
    >
      {searching ? renderResults() : renderStart()}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.6 },
  center: { textAlign: 'center' },

  section: { marginBottom: 22 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.lg, marginBottom: 10 },
  sectionTitle: { flex: 1 },
  all: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  allText: { fontSize: fontSizes.subhead, fontFamily: fonts.medium },
  cards: { paddingHorizontal: spacing.lg, gap: 10 },
  card: { width: CARD_WIDTH, borderRadius: 18, overflow: 'hidden' },

  recent: { marginBottom: 22 },
  recentRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg },
  recentText: { flex: 1, height: 44, justifyContent: 'center' },
  recentRemove: { width: 32, height: 44, alignItems: 'flex-end', justifyContent: 'center' },

  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10, paddingHorizontal: spacing.lg },
  tile: { width: '48.5%' },
  tileFill: { height: 60, borderRadius: 16, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14 },
  tileText: { flex: 1, color: '#fff', fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.semibold },

  spinner: { height: 240 },
  nothing: { alignItems: 'center', paddingHorizontal: 40, paddingTop: 56 },
  mascot: { width: 150, height: 145, marginBottom: 18 },
  nothingText: { marginTop: 6, fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.regular },
  create: { flex: 0, marginTop: 20 },
});
