import { View, StyleSheet, ScrollView } from 'react-native';
import { useTheme } from '../../theme/theme';
import { GridDeckSkeletonCard } from './DeckSkeleton';
import { useDeckGridCardHeight } from '../lists/DeckList';
import { useListBottomInset } from '../ui/TabBarInset';

// Discover's grid while it loads: the list cards' layout (creator row,
// ranking ribbon unless `ranked` is false, titles, bottom strip), 2 per row
// as in DeckList.
const CARD_MARGIN = 6;
const LIST_PADDING_HORIZONTAL = 12;
const LIST_PADDING_VERTICAL = 5;

export default function DiscoverDecksSkeleton({ ranked = true }) {
  const { colors } = useTheme();
  const listBottomInset = useListBottomInset();
  const cardHeight = useDeckGridCardHeight();

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ paddingBottom: listBottomInset }} /* top offset comes from the screen, same as the real list */
      showsVerticalScrollIndicator={false}
    >
      {[0, 1, 2].map((rowIndex) => (
        <View key={`skeleton_row_${rowIndex}`} style={styles.row}>
          {[0, 1].map((cardIndex) => (
            <GridDeckSkeletonCard
              key={`skeleton_card_${rowIndex}_${cardIndex}`}
              variant="favorite"
              ranked={ranked}
              height={cardHeight}
              delay={rowIndex * 100 + cardIndex * 50}
              style={cardIndex === 0 ? styles.first : styles.second}
            />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    paddingHorizontal: LIST_PADDING_HORIZONTAL,
    paddingVertical: LIST_PADDING_VERTICAL,
  },
  first: { marginRight: CARD_MARGIN },
  second: { marginLeft: CARD_MARGIN },
});
