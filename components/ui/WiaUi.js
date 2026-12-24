import { useCallback } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text } from './AppText';
import PhosphorIcon from './PhosphorIcon';
import { useTheme } from '../../theme/theme';
import { ICONS, getCategoryDecorIcon } from '../../theme/icons';
import {
  getCategoryColors, CARD_CORNER_LIGHT, CATEGORY_DECOR_COLOR, CARD_TITLE_SHADOW, cardStripColors,
} from '../../theme/colors';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';

/*
 * Small pieces shared by the Wia tab, its preview page, its sheets and the
 * card form:
 *   WIA_IMAGES      the hedgehog: still, waving once, preparing (loop), happy
 *   useCardsText    "20 kart" in the app language
 *   wiaNoticeKey    text key for an answer that isn't cards (busy, limit...)
 *   useRenewalDay   weekday the weekly allowance renews
 *   WiaButton       filled (orange) or outlined button
 *   WiaPill         short promo button: white on orange, orange on dark
 *   WiaDeckHeader   deck name on its category colour, strip with counts
 */

export const ORANGE_GRADIENT = ['#F98A21', '#FF6B35'];
const WHITE = '#FFFFFF';
const PROMO_TEXT = '#ff6b35';

export const WIA_IMAGES = {
  still: require('../../assets/images/wia_still.webp'),
  wave: require('../../assets/images/wia_wave.webp'),
  preparing: require('../../assets/images/wia_preparing.webp'),
  happy: require('../../assets/images/wia_happy.webp'),
};

// Codes with a text of their own; every other code means "it didn't work".
const NOTICES = {
  busy: 'wia.busy',
  too_fast: 'wia.busy',
  paused: 'wia.paused',
  talk_over: 'wia.talkOver',
  daily_limit: 'wia.dailyLimit',
  off: 'wia.off',
  refused: 'wia.refused',
};
export const wiaNoticeKey = (code) => NOTICES[code] || null;

export function useCardsText() {
  const { t } = useTranslation();
  return useCallback((count) => t('profile.activity.goalCount', { count, defaultValue: `${count} kart` }), [t]);
}

export function useRenewalDay(renewsAt) {
  const { i18n } = useTranslation();
  const date = new Date(renewsAt || 0);
  return renewsAt ? date.toLocaleDateString(i18n.language, { weekday: 'long' }) : '';
}

export function WiaButton({ text, onPress, outline = false, loading = false, disabled = false, height = 46, style }) {
  const { colors } = useTheme();
  const content = loading
    ? <ActivityIndicator size="small" color={WHITE} />
    : <Text style={styles.buttonText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{text}</Text>;
  const shape = { height, borderRadius: height / 2 };
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={text}
      style={[shape, disabled && styles.disabled, style]}
    >
      {outline ? (
        <View style={[styles.buttonFill, shape, styles.outline, { borderColor: colors.muted + '80' }]}>{content}</View>
      ) : (
        <LinearGradient colors={ORANGE_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.buttonFill, shape]}>
          {content}
        </LinearGradient>
      )}
    </TouchableOpacity>
  );
}

// Same shape as the button in the Home hero.
export function WiaPill({ text, icon = ICONS.wia, onPress, onOrange = false, style }) {
  const color = onOrange ? PROMO_TEXT : WHITE;
  const content = (
    <>
      <PhosphorIcon icon={icon} size={14} color={color} />
      <Text style={[styles.pillText, { color }]} numberOfLines={1}>{text}</Text>
    </>
  );
  return (
    <TouchableOpacity
      onPress={() => { triggerHaptic('light'); onPress?.(); }}
      activeOpacity={0.85}
      accessibilityRole="button"
      style={[styles.pillShape, style]}
    >
      {onOrange ? (
        <View style={[styles.pill, { backgroundColor: WHITE }]}>{content}</View>
      ) : (
        <LinearGradient colors={ORANGE_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.pill}>{content}</LinearGradient>
      )}
    </TouchableOpacity>
  );
}

/**
 * counts: [{ icon, text }] on the strip's left; badge: text on its right.
 */
export function WiaDeckHeader({ name, toName, sortOrder, counts, badge }) {
  const { colors } = useTheme();
  const gradient = getCategoryColors(colors, sortOrder);
  return (
    <View style={styles.deck}>
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <LinearGradient
        colors={CARD_CORNER_LIGHT}
        locations={[0, 0.6]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.3, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <PhosphorIcon icon={getCategoryDecorIcon(sortOrder)} size={120} color={CATEGORY_DECOR_COLOR} style={styles.decor} />
      <View style={styles.deckBody}>
        <Text style={styles.deckName} numberOfLines={toName ? 1 : 2}>{name}</Text>
        {toName ? (
          <View style={styles.deckTo}>
            <PhosphorIcon icon={ICONS.arrowRight} size={13} color={WHITE} />
            <Text style={styles.deckToText} numberOfLines={1}>{toName}</Text>
          </View>
        ) : null}
      </View>
      <LinearGradient colors={cardStripColors(gradient, 0.1)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.strip}>
        {counts.map(({ icon, text }) => (
          <View key={text} style={styles.count}>
            <PhosphorIcon icon={icon} size={15} color={WHITE} />
            <Text style={styles.countText} numberOfLines={1}>{text}</Text>
          </View>
        ))}
        {badge ? (
          <View style={styles.badge}>
            <Text style={[styles.badgeText, { color: gradient[1] }]}>{badge}</Text>
          </View>
        ) : null}
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  buttonFill: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  outline: { borderWidth: 1 },
  buttonText: { fontSize: fontSizes.body, fontFamily: fonts.semibold, color: WHITE },
  disabled: { opacity: 0.5 },

  pillShape: { alignSelf: 'flex-start', borderRadius: 20, overflow: 'hidden' },
  pill: { height: 38, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  pillText: { fontSize: fontSizes.subhead, fontFamily: fonts.bold },

  deck: { height: 122, overflow: 'hidden' },
  decor: { position: 'absolute', right: -14, top: -12, transform: [{ rotate: '-12deg' }] },
  deckBody: { flex: 1, paddingTop: 15, paddingHorizontal: 18 },
  deckName: { fontSize: fontSizes.bodyLarge, lineHeight: lineHeights.bodyLarge, fontFamily: fonts.semibold, color: WHITE, paddingRight: 40, ...CARD_TITLE_SHADOW },
  deckTo: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3, paddingRight: 60 },
  deckToText: { flexShrink: 1, fontSize: fontSizes.subhead, fontFamily: fonts.medium, color: WHITE, ...CARD_TITLE_SHADOW },
  strip: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 18,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.32)',
  },
  count: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  countText: { fontSize: fontSizes.footnote, fontFamily: fonts.semibold, color: WHITE },
  badge: { marginLeft: 'auto', height: 21, borderRadius: 11, paddingHorizontal: 9, justifyContent: 'center', backgroundColor: 'rgba(255, 255, 255, 0.92)' },
  badgeText: { fontSize: fontSizes.caption, fontFamily: fonts.semibold },
});
