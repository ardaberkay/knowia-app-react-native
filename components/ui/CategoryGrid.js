import { memo } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text } from './AppText';
import PhosphorIcon from './PhosphorIcon';
import { CATEGORY_ICONS, ICONS, getCategoryIcon } from '../../theme/icons';
import { getCategoryColors } from '../../theme/colors';
import { fitFontSize, fontSizes, fonts, lineHeights } from '../../theme/typography';
import { useTheme } from '../../theme/theme';
import { triggerHaptic } from '../../lib/hapticManager';

const SORT_ORDERS = Object.keys(CATEGORY_ICONS).map(Number);
const CIRCLE = 46;
const RING = CIRCLE + 10;
const MAX_WIDTH = 440;
/** Free space at the screen edges the grid is made for. */
export const CATEGORY_GRID_SIDE = 12;

/**
 * The 8 categories as round icons in their own colours, 4 per row.
 * selected: sort_orders of the picked ones (white ring; with `multiple` also a
 * tick, as more than one can be on). onPress(sortOrder).
 */
function CategoryGrid({ selected = [], onPress, multiple = false, style }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const cellWidth = Math.min(width - 2 * CATEGORY_GRID_SIDE, MAX_WIDTH) / 4;
  return (
    <View style={[styles.grid, style]} accessibilityRole={multiple ? undefined : 'radiogroup'}>
      {SORT_ORDERS.map((sortOrder) => {
        const on = selected.includes(sortOrder);
        const label = t(`categories.${sortOrder}`);
        const size = fitFontSize(label, cellWidth, fontSizes.footnote);
        return (
          <Pressable
            key={sortOrder}
            onPress={() => { triggerHaptic('selection'); onPress(sortOrder); }}
            accessibilityRole={multiple ? 'checkbox' : 'radio'}
            accessibilityState={{ checked: on }}
            accessibilityLabel={label}
            style={({ pressed }) => [styles.cell, pressed && styles.pressed]}
          >
            <View style={[styles.ring, on && { borderColor: colors.text }]}>
              <LinearGradient colors={getCategoryColors(colors, sortOrder)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.circle}>
                <PhosphorIcon icon={getCategoryIcon(sortOrder)} size={24} color="#fff" />
              </LinearGradient>
              {on && multiple ? (
                <View style={[styles.tick, { backgroundColor: colors.text }]}>
                  <PhosphorIcon icon={ICONS.check} size={11} color={colors.background} />
                </View>
              ) : null}
            </View>
            <Text
              // one long word shrinks further instead of being cut in two
              numberOfLines={size < fontSizes.footnote && !label.includes(' ') ? 1 : 2}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              style={[styles.label, { fontSize: size, color: on ? colors.text : colors.muted }, on && styles.labelOn]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default memo(CategoryGrid);

const styles = StyleSheet.create({
  grid: { width: '100%', maxWidth: MAX_WIDTH, flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
  cell: { width: '25%', alignItems: 'center', gap: 4 },
  pressed: { opacity: 0.6 },
  ring: { width: RING, height: RING, borderRadius: RING / 2, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2, alignItems: 'center', justifyContent: 'center' },
  tick: { position: 'absolute', top: -2, right: -2, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  label: { lineHeight: lineHeights.footnote, fontFamily: fonts.medium, textAlign: 'center' },
  labelOn: { fontFamily: fonts.semibold },
});
