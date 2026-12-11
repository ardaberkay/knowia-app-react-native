import { useEffect, useState } from 'react';
import { View, StyleSheet, Platform, Pressable } from 'react-native';
import { Image } from './AppImage';
import { Text } from './AppText';
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg';
import { fonts } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';

const ORANGE = '#F98A21';
const BG = '#1E1E1E';

/**
 * The home screen card widget drawn in the app (Profile, Widget settings),
 * looking like widgets/KnowiaCardWidget.*: same colours, folded corner, logo,
 * and the flip style (answer hidden, flip button).
 *
 * card: { deck, q, a, ex, tr, md? } (deck already in capitals)
 * mode: 'open' | 'flip'
 * size: 'medium' (wide, like the medium widget) | 'small' (square)
 * Fixed proportions, so swapping the card never moves the layout.
 */
export default function WidgetPreview({ card, mode = 'open', size = 'medium', style }) {
  const medium = size === 'medium';
  const android = Platform.OS === 'android';
  const hPad = medium ? 18 : 14;
  // Flip style: the flip button shows the answer, as on the widget. A new
  // card or style hides it again.
  const [revealed, setRevealed] = useState(false);
  useEffect(() => setRevealed(false), [card?.q, card?.a, mode]);
  const showAnswer = mode !== 'flip' || revealed;
  const fit = card?.md || { q: 2, a: 2, ex: false };
  const qLines = medium ? Math.min(fit.q, 2) : 2;
  const showExample = medium && showAnswer && fit.ex && !!card?.ex;
  const flipButton = mode === 'flip' && !revealed;

  const reveal = () => {
    triggerHaptic('light');
    setRevealed(true);
  };

  return (
    <View
      style={[styles.widget, { aspectRatio: medium ? 338 / 158 : 1, paddingHorizontal: hPad }, style]}
      accessible={false}
    >
      <View style={styles.deckRow}>
        {android ? <Image source={require('../../assets/widget/logo.png')} style={styles.rowLogo} /> : null}
        <Text allowFontScaling={false} style={styles.deck} numberOfLines={1}>
          {card?.deck || ''}
        </Text>
      </View>
      <Text
        allowFontScaling={false}
        style={[styles.q, { fontSize: medium ? 21 : 17, lineHeight: medium ? 25 : 21 }]}
        numberOfLines={showExample ? 1 : qLines}
      >
        {card?.q || ''}
      </Text>
      {showAnswer ? (
        <Text allowFontScaling={false} style={styles.a} numberOfLines={showExample ? 1 : 2}>
          {card?.a || ''}
        </Text>
      ) : null}
      {showExample ? (
        <>
          <View style={styles.divider} />
          <Text allowFontScaling={false} style={[styles.ex, { marginRight: android ? 96 : 30 }]} numberOfLines={1}>
            {card.ex}
          </Text>
          {card.tr ? (
            <Text allowFontScaling={false} style={[styles.ex, styles.tr, { marginRight: android ? 96 : 30 }]} numberOfLines={1}>
              {card.tr}
            </Text>
          ) : null}
        </>
      ) : null}

      <Image source={require('../../assets/widget/fold.png')} style={styles.fold} />

      {android ? (
        <View style={[styles.buttons, { right: hPad - 4, bottom: 12 }]}>
          {flipButton ? (
            <Pressable onPress={reveal} hitSlop={8} style={[styles.circle, { backgroundColor: '#2C2C2C' }]}>
              <Image source={require('../../assets/widget/flip.png')} style={styles.icon} />
            </Pressable>
          ) : null}
          {medium ? (
            <View style={[styles.circle, { backgroundColor: ORANGE }]}>
              <Image source={require('../../assets/widget/next.png')} style={styles.icon} />
            </View>
          ) : null}
        </View>
      ) : (
        <>
          {flipButton ? (
            <Pressable onPress={reveal} hitSlop={12} style={[styles.iosFlip, { left: hPad }]}>
              <Image source={require('../../assets/widget/flip.png')} style={styles.iosFlipIcon} />
            </Pressable>
          ) : null}
          <Image
            source={require('../../assets/widget/logo.png')}
            style={[styles.logo, { right: hPad, bottom: medium ? 16 : 14 }]}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  widget: {
    width: '100%',
    backgroundColor: BG,
    borderRadius: 22,
    borderCurve: 'continuous',
    overflow: 'hidden',
    paddingTop: 14,
    gap: 3,
  },
  deckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 24,
  },
  rowLogo: {
    width: 16,
    height: 16,
  },
  deck: {
    color: ORANGE,
    fontSize: 10,
    fontFamily: fonts.semibold,
    flexShrink: 1,
  },
  q: {
    color: '#FFFFFF',
    fontFamily: fonts.bold,
  },
  a: {
    color: '#E0E0E0',
    fontSize: 15,
    lineHeight: 19,
  },
  fold: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 34,
    height: 34,
  },
  logo: {
    position: 'absolute',
    width: 22,
    height: 22,
  },
  iosFlip: {
    position: 'absolute',
    bottom: 14,
  },
  iosFlipIcon: {
    width: 20,
    height: 20,
  },
  divider: {
    width: 24,
    height: 2,
    backgroundColor: ORANGE,
    marginTop: 4,
    marginBottom: 2,
  },
  ex: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 15,
  },
  tr: {
    color: '#BDBDBD',
  },
  buttons: {
    position: 'absolute',
    flexDirection: 'row',
    gap: 8,
  },
  circle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    width: 18,
    height: 18,
  },
});

/**
 * The medium widget with a soft orange light behind it (Widget settings).
 */
export function WidgetShowcase({ card, mode, style }) {
  return (
    <View style={[showcaseStyles.stage, style]}>
      <View pointerEvents="none" style={showcaseStyles.glow}>
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="widgetGlow" cx="50%" cy="50%" rx="55%" ry="55%" fx="50%" fy="50%">
              <Stop offset="0" stopColor={ORANGE} stopOpacity={0.3} />
              <Stop offset="0.55" stopColor={ORANGE} stopOpacity={0.09} />
              <Stop offset="1" stopColor={ORANGE} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#widgetGlow)" />
        </Svg>
      </View>
      <WidgetPreview card={card} mode={mode} size="medium" />
    </View>
  );
}

/**
 * The medium widget drawn small (Profile row), exactly as the big one,
 * scaled down. Not interactive.
 */
export function WidgetThumbnail({ card, mode, width = 118 }) {
  const scale = width / THUMB_BASE;
  return (
    <View pointerEvents="none" style={{ width, height: (width * 158) / 338, overflow: 'hidden', borderRadius: 22 * scale }}>
      <View style={{ width: THUMB_BASE, transform: [{ scale }], transformOrigin: 'top left' }}>
        <WidgetPreview card={card} mode={mode} size="medium" />
      </View>
    </View>
  );
}

const THUMB_BASE = 338;

const showcaseStyles = StyleSheet.create({
  stage: {
    paddingVertical: 20,
  },
  glow: {
    position: 'absolute',
    top: -10,
    bottom: -10,
    left: -14,
    right: -14,
  },
});
