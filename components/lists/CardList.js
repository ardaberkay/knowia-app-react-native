import React, { useState, useEffect, useRef } from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import Reanimated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import { useTheme } from '../../theme/theme';
import { fontSizes, fonts } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import PhosphorIcon from '../ui/PhosphorIcon';
import { Image } from '../ui/AppImage';
import { ICONS } from '../../theme/icons';

const ACCENT = '#F98A21';
const PRESS_SPRING = { mass: 0.5, damping: 30, stiffness: 400 };
const WATERMARK_SIZE = 96;

// Learning status → faded 3D watermark (trophy, flame, sparkle) + label.
// The images already carry their fade (35% alpha, softened colour), so the
// rows draw them as they are: three small files shared by every row.
const STATUS_LOOK = {
  learned: { image: require('../../assets/images/status/learned.webp'), labelKey: 'deckDetail.learned', fallback: 'Öğrenildi' },
  learning: { image: require('../../assets/images/status/learning.webp'), labelKey: 'deckDetail.learning', fallback: 'Öğreniliyor' },
  new: { image: require('../../assets/images/status/new.webp'), labelKey: 'deckDetail.new', fallback: 'Yeni' },
};
// Buttons a little more solid than iconBackground, so the watermark behind
// them only shows through faintly and their icons stay sharp.
const ICON_BUTTON_BG = 'rgba(58, 58, 58, 0.72)';

/**
 * One card in a cards list (deck cards, chapter cards, favourites, Library).
 * Question and answer one line each; favourite and read-aloud on the right;
 * the learning status as a large faded 3D image in the bottom-right corner.
 *
 * status: 'learned' | 'learning' | 'new' | undefined (no icon)
 * onToggleFavorite: may return a promise; a rejection (or false) undoes the
 *   instant icon change.
 * onSpeak / isSpeaking: read-aloud of the question (omit onSpeak to hide it).
 * picture: image source shown on the right instead of the buttons (CSV import).
 * selectionMode / isSelected / onToggleSelect: chapter cards' edit mode
 *   (checkbox on the left, favourite and read-aloud hidden).
 */
function CardListItem({
  question,
  answer,
  status,
  isFavorite,
  onPress,
  onToggleFavorite,
  onSpeak,
  isSpeaking = false,
  picture,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();

  // Favourite changes on tap; the parent's value wins whenever it changes.
  const [localFavorite, setLocalFavorite] = useState(Boolean(isFavorite));
  useEffect(() => { setLocalFavorite(Boolean(isFavorite)); }, [isFavorite]);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const handleFavoritePress = async () => {
    if (!onToggleFavorite) return;
    triggerHaptic('medium');
    const previous = localFavorite;
    setLocalFavorite(!previous);
    try {
      const result = await onToggleFavorite();
      if (result === false && mountedRef.current) setLocalFavorite(previous);
    } catch {
      if (mountedRef.current) setLocalFavorite(previous);
    }
  };

  const pressed = useSharedValue(0);
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: withSpring(pressed.value ? 0.98 : 1, PRESS_SPRING) }],
  }));

  const look = status ? STATUS_LOOK[status] || STATUS_LOOK.new : null;
  const statusLabel = look ? t(look.labelKey, look.fallback) : null;
  const handlePress = selectionMode ? onToggleSelect : onPress;

  return (
    <Reanimated.View style={pressStyle}>
      <Pressable
        onPress={handlePress}
        disabled={!handlePress}
        onPressIn={() => { pressed.value = 1; }}
        onPressOut={() => { pressed.value = 0; }}
        accessibilityRole={handlePress ? 'button' : undefined}
        accessibilityLabel={[question, answer, statusLabel].filter(Boolean).join(', ')}
        accessibilityState={selectionMode ? { selected: isSelected } : undefined}
        style={[
          styles.card,
          {
            backgroundColor: selectionMode && isSelected ? ACCENT + '14' : colors.cardBackground,
            borderColor: selectionMode && isSelected ? ACCENT : colors.cardBorder,
          },
        ]}
      >
        {/* status watermark, clipped by the card's corner */}
        {look ? (
          <Image source={look.image} style={styles.watermark} contentFit="contain" />
        ) : null}

        <View style={styles.textCol}>
          <Text style={[styles.text, { color: colors.cardQuestionText }]} numberOfLines={1} ellipsizeMode="tail">
            {question}
          </Text>
          <View style={[styles.divider, { backgroundColor: colors.muted + '40' }]} />
          <Text style={[styles.text, { color: colors.cardQuestionText }]} numberOfLines={1} ellipsizeMode="tail">
            {answer}
          </Text>
        </View>

        {picture ? (
          <Image source={picture} style={styles.picture} contentFit="cover" />
        ) : (
          <View style={styles.actions}>
            {selectionMode ? (
              <View style={styles.checkboxSlot}>
                <View style={[styles.checkbox, { borderColor: ACCENT, backgroundColor: isSelected ? ACCENT : 'transparent' }]}>
                  {isSelected ? <PhosphorIcon icon={ICONS.check} size={14} color="#FFFFFF" /> : null}
                </View>
              </View>
            ) : (
              <>
              {onToggleFavorite ? (
                <Pressable
                  onPress={handleFavoritePress}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={localFavorite
                    ? t('cardDetail.removeFavorite', 'Favorilerden çıkar')
                    : t('cardDetail.addFavorite', 'Favorilere ekle')}
                  style={({ pressed: p }) => [styles.iconBtn, { backgroundColor: ICON_BUTTON_BG, opacity: p ? 0.7 : 1 }]}
                >
                  <PhosphorIcon
                    icon={localFavorite ? ICONS.favorite : ICONS.favoriteOff}
                    size={19}
                    color={localFavorite ? ACCENT : colors.muted}
                  />
                </Pressable>
              ) : null}
              {onSpeak ? (
                <Pressable
                  onPress={onSpeak}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={isSpeaking ? t('cardDetail.stopReading', 'Okumayı durdur') : t('cardDetail.readQuestion', 'Soruyu sesli oku')}
                  style={({ pressed: p }) => [
                    styles.iconBtn,
                    { backgroundColor: ICON_BUTTON_BG, opacity: p ? 0.7 : 1 },
                  ]}
                >
                  <PhosphorIcon icon={isSpeaking ? ICONS.stopSpeak : ICONS.speak} size={18} color={colors.muted} />
                </Pressable>
              ) : null}
              </>
            )}
          </View>
        )}
      </Pressable>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    minHeight: 92,
    borderRadius: 28,
    paddingHorizontal: 18,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  // under the read-aloud button, half past the bottom-right corner
  watermark: { position: 'absolute', right: -19, bottom: -26, width: WATERMARK_SIZE, height: WATERMARK_SIZE },
  // same height as the two buttons, so the card keeps its size in edit mode
  checkboxSlot: { width: 36, height: 80, alignItems: 'center', justifyContent: 'center' },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: { flex: 1, minWidth: 0 },
  text: { fontSize: fontSizes.body, fontFamily: fonts.semibold, letterSpacing: 0.2 },
  divider: { height: 1.5, borderRadius: 1, marginVertical: 10, marginRight: 8 },
  picture: { width: 60, height: 60, borderRadius: 14, marginLeft: 12 },
  actions: { marginLeft: 12, gap: 8, alignItems: 'center' },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});

export default React.memo(CardListItem);
