import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text } from './AppText';
import PhosphorIcon from './PhosphorIcon';
import { useTheme } from '../../theme/theme';
import { getCategoryColors } from '../../theme/colors';
import { CATEGORY_ICONS, getCategoryDecorIcon } from '../../theme/icons';
import { lineHeights, textStyles } from '../../theme/typography';
import { spacing } from '../../theme/layout';

const SORT_ORDERS = Object.keys(CATEGORY_ICONS).map(Number);
const TILE_HEIGHT = 60;
const ICON_SIZE = 70;

/**
 * The 8 categories, two per row (Keşfet, search). The tiles stay dark so the
 * coloured deck cards around them stand out; the category's colour is only in
 * the large icon and the light behind it. Names may run over the icon, so it
 * stays faint enough to read white text on it.
 */
function CategoryTiles({ onPress }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={styles.tiles}>
      {SORT_ORDERS.map((sortOrder) => {
        const [light, dark] = getCategoryColors(colors, sortOrder);
        return (
          <Pressable
            key={sortOrder}
            onPress={() => onPress(sortOrder)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.tile, { backgroundColor: colors.cardBackground }, pressed && styles.pressed]}
          >
            <LinearGradient colors={[`${dark}00`, `${dark}80`]} locations={[0.25, 1]} start={{ x: 0, y: 0.3 }} end={{ x: 1, y: 0.7 }} style={StyleSheet.absoluteFill} />
            <PhosphorIcon icon={getCategoryDecorIcon(sortOrder)} size={ICON_SIZE} color={`${light}73`} style={styles.icon} />
            <Text style={styles.text} numberOfLines={2}>{t(`categories.${sortOrder}`)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default memo(CategoryTiles);

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10, paddingHorizontal: spacing.lg },
  tile: { width: '48.5%', height: TILE_HEIGHT, borderRadius: 16, overflow: 'hidden', justifyContent: 'center', paddingLeft: 14 },
  pressed: { opacity: 0.6 },
  icon: { position: 'absolute', right: -10, top: 0, transform: [{ rotate: '-10deg' }] },
  text: { ...textStyles.headline, lineHeight: lineHeights.body, color: '#fff' },
});
