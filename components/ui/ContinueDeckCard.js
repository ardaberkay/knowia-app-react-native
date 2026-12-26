import { memo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text } from './AppText';
import PhosphorIcon from './PhosphorIcon';
import { ICONS, getCategoryDecorIcon } from '../../theme/icons';
import { CARD_CORNER_LIGHT, CARD_TITLE_SHADOW, CATEGORY_DECOR_COLOR, getCategoryColors } from '../../theme/colors';
import { fontSizes, fonts } from '../../theme/typography';
import { useTheme } from '../../theme/theme';

const HEIGHT = 148;
const DECOR_SIZE = 130;

/**
 * Wide card of the deck studied last (top of Çalıştığım Desteler): names, how
 * many cards are left and the progress along the bottom edge.
 */
function ContinueDeckCard({ deck, onPress, style }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const gradient = getCategoryColors(colors, deck.categories?.sort_order);
  const { remaining = 0, progress = 0 } = deck.deckProgress || {};
  return (
    <TouchableOpacity
      onPress={() => onPress(deck)}
      activeOpacity={0.9}
      accessibilityRole="button"
      style={[styles.card, { backgroundColor: gradient[1] }, style]}
    >
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={CARD_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.3, y: 1 }} style={StyleSheet.absoluteFill} />
      <PhosphorIcon icon={getCategoryDecorIcon(deck.categories?.sort_order)} size={DECOR_SIZE} color={CATEGORY_DECOR_COLOR} style={styles.decor} />
      <View>
        <Text style={[styles.name, { color: colors.headText }]} numberOfLines={1}>{deck.name}</Text>
        {deck.to_name ? <Text style={styles.toName} numberOfLines={1}>{deck.to_name}</Text> : null}
      </View>
      <View style={styles.bottom}>
        <Text style={styles.left} numberOfLines={1}>{t('home.cardsLeft', { n: remaining, defaultValue: '{{n}} kart kaldı' })}</Text>
        <View style={styles.button}>
          <PhosphorIcon icon={ICONS.play} size={14} color="#1C1C1C" />
          <Text style={styles.buttonText}>{t('home.activity.continue', 'Devam et')}</Text>
        </View>
      </View>
      <View style={[styles.progress, { width: `${Math.round(Math.min(1, progress) * 100)}%` }]} />
      <View style={styles.border} pointerEvents="none" />
    </TouchableOpacity>
  );
}

export default memo(ContinueDeckCard);

const styles = StyleSheet.create({
  card: { height: HEIGHT, borderRadius: 24, overflow: 'hidden', paddingHorizontal: 18, paddingTop: 16, paddingBottom: 16, justifyContent: 'space-between' },
  border: { ...StyleSheet.absoluteFillObject, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.14)' },
  decor: { position: 'absolute', right: -34, top: 12, transform: [{ rotate: '-10deg' }] },
  name: { fontSize: fontSizes.title3, fontFamily: fonts.semibold, ...CARD_TITLE_SHADOW },
  toName: { fontSize: fontSizes.body, fontFamily: fonts.medium, color: 'rgba(255, 255, 255, 0.85)', marginTop: 3, ...CARD_TITLE_SHADOW },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  left: { flexShrink: 1, fontSize: fontSizes.subhead, fontFamily: fonts.semibold, color: '#fff' },
  button: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#fff' },
  buttonText: { fontSize: fontSizes.body, fontFamily: fonts.semibold, color: '#1C1C1C' },
  progress: { position: 'absolute', left: 0, bottom: 0, height: 4, backgroundColor: '#F98A21' },
});
