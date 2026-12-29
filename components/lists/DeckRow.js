import { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import DeckCard, { useDeckCardSize } from '../ui/DeckUi';
import { RANK_LIMIT } from '../ui/RankRibbon';
import DeckSkeleton from '../skeleton/DeckSkeleton';
import { DeckCard as LibraryDeckCard } from './DeckList';
import { useTheme } from '../../theme/theme';
import { getCategoryColors } from '../../theme/colors';
import { ICONS, getCategoryDecorIcon } from '../../theme/icons';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/layout';

const CARD_GAP = 10; // the cards' own right margin
const LIBRARY_CARD_ICON = { verticalIconSize: 120 };

/**
 * Title of a page section, as on Home: with `onAll` an arrow at the end, and
 * the whole row opens the full list. `right`: anything else at the end.
 * `roomy`: as much space under it as over the favourites carousel (Keşfet).
 */
export function SectionHead({ title, onAll, right, roomy = false }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const Wrapper = onAll ? Pressable : View;
  return (
    <Wrapper
      {...(onAll ? {
        onPress: onAll,
        hitSlop: { top: 10, bottom: 8 },
        accessibilityRole: 'button',
        accessibilityLabel: `${title}, ${t('library.all', 'Tümü')}`,
      } : null)}
      style={[styles.head, roomy && styles.headRoomy]}
    >
      <Text style={[typography.styles.title3, styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
      {onAll ? <PhosphorIcon icon={ICONS.chevronRight} size={20} color={colors.linkMuted} /> : null}
      {right}
    </Wrapper>
  );
}

/**
 * One row of decks under a title, scrolling sideways, with Home's cards
 * (search results, Keşfet). Each deck may carry its card `variant`; own decks
 * ('myDecks') look as in the library. favorites: Set of deck ids.
 * ranked: ribbons 1-3 on the first cards. loading: placeholder cards.
 * roomy: Keşfet's larger spacing.
 */
function DeckRow({ title, decks, favorites, onAll, onPressDeck, onToggleFavorite, ranked = false, loading = false, roomy = false }) {
  const { colors } = useTheme();
  const size = useDeckCardSize();
  return (
    <View style={[styles.section, roomy && styles.sectionRoomy]}>
      <SectionHead title={title} onAll={onAll} roomy={roomy} />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.cards}
        decelerationRate="fast"
        snapToInterval={size.width + CARD_GAP}
        snapToAlignment="start"
      >
        {loading ? [0, 1, 2].map((i) => <DeckSkeleton key={i} />) : decks.map((deck, i) => (
          deck.variant === 'myDecks' ? (
            <LibraryDeckCard
              key={deck.id}
              deck={deck}
              onPress={onPressDeck}
              onToggleFavorite={onToggleFavorite}
              isInitiallyFavorite={favorites.has(deck.id)}
              colors={colors}
              variant="myDecks"
              compact
              gradientColors={getCategoryColors(colors, deck.categories?.sort_order)}
              categoryIcon={getCategoryDecorIcon(deck.categories?.sort_order)}
              cardStyle={[styles.libraryCard, { width: size.width }]}
              height={size.height}
              iconDimensions={LIBRARY_CARD_ICON}
            />
          ) : (
            <DeckCard
              key={deck.id}
              deck={deck}
              colors={colors}
              typography={typography}
              variant={deck.variant === 'inProgress' ? 'inProgress' : 'default'}
              rank={ranked && i < RANK_LIMIT ? i + 1 : undefined}
              onPress={onPressDeck}
              isFavorite={favorites.has(deck.id)}
              onToggleFavorite={onToggleFavorite}
            />
          )
        ))}
      </ScrollView>
    </View>
  );
}

export default memo(DeckRow);

const styles = StyleSheet.create({
  section: { marginBottom: 24 }, // + 8 under the cards
  sectionRoomy: { marginBottom: 32 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.lg, marginBottom: 16 },
  headRoomy: { marginBottom: 32 },
  title: { flex: 1 },
  cards: { paddingLeft: spacing.lg, paddingRight: spacing.lg - CARD_GAP },
  libraryCard: { borderRadius: 18, overflow: 'hidden', marginRight: CARD_GAP, marginBottom: 8 },
});
