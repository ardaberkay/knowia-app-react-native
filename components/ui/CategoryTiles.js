import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text } from './AppText';
import PhosphorIcon from './PhosphorIcon';
import { useTheme } from '../../theme/theme';
import { CARD_CORNER_LIGHT, getCategoryColors } from '../../theme/colors';
import { CATEGORY_ICONS, getCategoryIcon } from '../../theme/icons';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';
import { spacing } from '../../theme/layout';

const SORT_ORDERS = Object.keys(CATEGORY_ICONS).map(Number);

/** The 8 categories as wide tiles in their own colours, two per row (Keşfet, search). */
function CategoryTiles({ onPress }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={styles.tiles}>
      {SORT_ORDERS.map((sortOrder) => (
        <Pressable
          key={sortOrder}
          onPress={() => onPress(sortOrder)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        >
          <LinearGradient colors={getCategoryColors(colors, sortOrder)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fill}>
            <LinearGradient colors={CARD_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 0.7 }} style={StyleSheet.absoluteFill} />
            <PhosphorIcon icon={getCategoryIcon(sortOrder)} size={24} color="#fff" />
            <Text style={styles.text} numberOfLines={2}>{t(`categories.${sortOrder}`)}</Text>
          </LinearGradient>
        </Pressable>
      ))}
    </View>
  );
}

export default memo(CategoryTiles);

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10, paddingHorizontal: spacing.lg },
  tile: { width: '48.5%' },
  pressed: { opacity: 0.6 },
  fill: { height: 60, borderRadius: 16, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14 },
  text: { flex: 1, color: '#fff', fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.semibold },
});
