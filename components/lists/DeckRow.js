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
import { fontSizes, fonts, typography } from '../../theme/typography';
import { spacing } from '../../theme/layout';

const CARD_GAP = 10; // the cards' own right margin
const LIBRARY_CARD_ICON = { verticalIconSize: 120 };

/** Title of a page section; `onAll` adds "Tümü" at the end, `right` anything else. */
export function SectionHead({ title, onAll, right }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={styles.head}>
      <Text style={[typography.styles.title3, styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
      {onAll ? (
        <Pressable onPress={onAll} hitSlop={12} accessibilityRole="button" style={({ pressed }) => [styles.all, pressed && styles.pressed]}>
          <Text style={[styles.allText, { color: colors.muted }]}>{t('library.all', 'Tümü')}</Text>
          <PhosphorIcon icon={ICONS.chevronRight} size={13} color={colors.muted} />
        </Pressable>
      ) : null}
      {right}
    </View>
  );
}

/**
 * One row of decks under a title, scrolling sideways, with Home's cards
 * (search results, Keşfet). Each deck may carry its card `variant`; own decks
 * ('myDecks') look as in the library. favorites: Set of deck ids.
 * ranked: ribbons 1-3 on the first cards. loading: placeholder cards.
 */
function DeckRow({ title, decks, favorites, onAll, onPressDeck, onToggleFavorite, ranked = false, loading = false }) {
  const { colors } = useTheme();
  const size = useDeckCardSize();
  return (
    <View style={styles.section}>
      <SectionHead title={title} onAll={onAll} />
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
  section: { marginBottom: 14 }, // + 8 under the cards
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.lg, marginBottom: 10 },
  title: { flex: 1 },
  all: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  allText: { fontSize: fontSizes.subhead, fontFamily: fonts.medium },
  pressed: { opacity: 0.6 },
  cards: { paddingLeft: spacing.lg, paddingRight: spacing.lg - CARD_GAP },
  libraryCard: { borderRadius: 18, overflow: 'hidden', marginRight: CARD_GAP, marginBottom: 8 },
});
