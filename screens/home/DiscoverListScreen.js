import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import DeckList from '../../components/lists/DeckList';
import { useListBottomInset } from '../../components/ui/TabBarInset';
import { useAuth } from '../../contexts/AuthContext';
import { getDiscoverDecks, peekDiscoverDecks, withKnowiaAuthors } from '../../services/DeckService';
import { addFavoriteDeck, removeFavoriteDeck } from '../../services/FavoriteService';
import { useTheme } from '../../theme/theme';

const LIST_LIMIT = 50;
const NO_FAVORITES = []; // the decks carry is_favorite themselves

/**
 * The full Trend or Yeni list of the Keşfet tab. Route param `tab`: 'trend'
 * (the first three carry a ribbon) or 'new'. Starts below the see-through
 * system header, the cards dissolve under it on scroll.
 */
export default function DiscoverListScreen() {
  const navigation = useNavigation();
  const tab = useRoute().params?.tab || 'trend';
  const { colors } = useTheme();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const listBottomInset = useListBottomInset(0, { automaticInsets: true });

  // undefined while it loads for the first time; the Keşfet tab has usually
  // cached the same list already
  const [decks, setDecks] = useState(() => {
    const cached = peekDiscoverDecks(userId, tab, 'all', LIST_LIMIT);
    return cached ? withKnowiaAuthors(cached) : undefined;
  });
  const decksRef = useRef(decks);
  decksRef.current = decks;
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (force = false) => {
    try {
      const next = withKnowiaAuthors(await getDiscoverDecks(userId, tab, 'all', LIST_LIMIT, force));
      // same list as the cached one: keep it, so the cards aren't drawn again
      setDecks((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    } catch (error) {
      console.error('Error loading decks:', error);
      setDecks((prev) => prev || []);
    }
  }, [tab, userId]);
  useEffect(() => { load(); }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  }, [load]);

  const openDeck = useCallback((deck) => navigation.navigate('DeckDetail', { deck }), [navigation]);

  const toggleFavorite = useCallback(async (deckId) => {
    if (!userId) return;
    const wasFavorite = decksRef.current?.find((deck) => deck.id === deckId)?.is_favorite === true;
    const mark = (on) => setDecks((prev) => prev?.map((deck) => (deck.id === deckId ? { ...deck, is_favorite: on } : deck)));
    mark(!wasFavorite);
    try {
      await (wasFavorite ? removeFavoriteDeck : addFavoriteDeck)(userId, deckId);
    } catch (error) {
      console.error('Error toggling favorite:', error);
      mark(wasFavorite);
    }
  }, [userId]);

  return (
    <SafeAreaView edges={['left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <DeckList
        decks={decks}
        favoriteDecks={NO_FAVORITES}
        onToggleFavorite={toggleFavorite}
        onPressDeck={openDeck}
        cardVariant="favorite"
        layoutMode="double"
        loading={!decks}
        refreshing={refreshing}
        onRefresh={refresh}
        ranked={tab === 'trend'}
        contentInsetAdjustmentBehavior="automatic"
        contentPaddingTop={8}
        contentPaddingBottom={listBottomInset}
        // 4 rows (8 decks) in the first frame: about 6 show, the push starts sooner
        initialNumToRender={4}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
