import { useMemo } from 'react';
import { View, StyleSheet, ScrollView, useWindowDimensions } from 'react-native';
import { useTheme } from '../../theme/theme';
import { GridDeckSkeletonCard } from './DeckSkeleton';
import { useDeckGridCardHeight } from '../lists/DeckList';
import { useListBottomInset } from '../ui/TabBarInset';

// Destelerim while it loads: the grid cards' layout (counts row, titles,
// strip with progress), 2 per row as in DeckList.
export default function MyDecksSkeleton({ ListHeaderComponent, contentPaddingTop }) {
  const { colors } = useTheme();
  const listBottomInset = useListBottomInset();

  const { height } = useWindowDimensions();

  const DECK_SKELETON_VERTICAL_HEIGHT = useDeckGridCardHeight();

  const responsiveSpacing = useMemo(() => ({
    cardMargin: 6,
    listPaddingHorizontal: 12,
    listPaddingVertical: 5,
  }), []);

  const listTopClearance = contentPaddingTop != null ? contentPaddingTop : height * 0.11;

  const listHeader =
    ListHeaderComponent == null
      ? null
      : typeof ListHeaderComponent === 'function'
        ? ListHeaderComponent()
        : ListHeaderComponent;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: listTopClearance }}>
      {listHeader}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: listBottomInset, paddingTop: 4 }}
        showsVerticalScrollIndicator={false}
      >
      {/* Same grid as Destelerim's DeckList: 2 cards per row */}
      {[0, 1, 2].map((rowIndex) => (
        <View
          key={`skeleton_row_${rowIndex}`}
          style={[skeletonStyles.row, { paddingHorizontal: responsiveSpacing.listPaddingHorizontal, paddingVertical: responsiveSpacing.listPaddingVertical }]}
        >
          {[0, 1].map((cardIndex) => (
            <GridDeckSkeletonCard
              key={`skeleton_card_${rowIndex}_${cardIndex}`}
              variant="myDecks"
              height={DECK_SKELETON_VERTICAL_HEIGHT}
              delay={rowIndex * 100 + cardIndex * 50}
              style={cardIndex === 0 ? { marginRight: responsiveSpacing.cardMargin } : { marginLeft: responsiveSpacing.cardMargin }}
            />
          ))}
        </View>
      ))}
      </ScrollView>
    </View>
  );
}

const skeletonStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
  },
});
