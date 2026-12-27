import { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { DeckCard } from './DeckList';
import { GridDeckSkeletonCard } from '../skeleton/DeckSkeleton';
import { useTheme } from '../../theme/theme';
import { getCategoryColors } from '../../theme/colors';
import { ICONS, getCategoryDecorIcon } from '../../theme/icons';
import { fontSizes, fonts, typography } from '../../theme/typography';
import { spacing } from '../../theme/layout';

const CARD_WIDTH = 142;
const CARD_HEIGHT = Math.round(CARD_WIDTH * 1.32);
const CARD_ICON = { verticalIconSize: 110 };
const MEDALS = 3;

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
 * One row of decks under a title, scrolling sideways (search results, Keşfet).
 * Each deck may carry its card `variant`. favorites: Set of deck ids.
 * ranked: ribbons 1-3 on the first cards. loading: placeholder cards.
 */
function DeckRow({ title, decks, favorites, onAll, onPressDeck, onToggleFavorite, ranked = false, loading = false }) {
  const { colors } = useTheme();
  return (
    <View style={styles.section}>
      <SectionHead title={title} onAll={onAll} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.cards}>
        {loading ? [0, 1, 2].map((i) => (
          <GridDeckSkeletonCard key={i} variant="favorite" ranked={ranked} height={CARD_HEIGHT} delay={i * 80} style={styles.card} />
        )) : decks.map((deck, i) => {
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
              showPopularityBadge={ranked && i < MEDALS ? 'trend' : false}
            />
          );
        })}
      </ScrollView>
    </View>
  );
}

export default memo(DeckRow);

const styles = StyleSheet.create({
  section: { marginBottom: 22 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.lg, marginBottom: 10 },
  title: { flex: 1 },
  all: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  allText: { fontSize: fontSizes.subhead, fontFamily: fonts.medium },
  pressed: { opacity: 0.6 },
  cards: { paddingHorizontal: spacing.lg, gap: 10 },
  card: { width: CARD_WIDTH, borderRadius: 18, overflow: 'hidden' },
});
