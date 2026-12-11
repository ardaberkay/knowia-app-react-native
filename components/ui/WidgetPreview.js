import { View, StyleSheet, Platform } from 'react-native';
import { Image } from './AppImage';
import { Text } from './AppText';
import { LinearGradient } from 'expo-linear-gradient';
import { fonts } from '../../theme/typography';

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
  const flip = mode === 'flip';
  const fit = card?.md || { q: 2, a: 2, ex: false };
  const qLines = medium ? Math.min(fit.q, 2) : 2;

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
        numberOfLines={qLines}
      >
        {card?.q || ''}
      </Text>
      {!flip ? (
        <Text allowFontScaling={false} style={styles.a} numberOfLines={medium ? 2 : 2}>
          {card?.a || ''}
        </Text>
      ) : null}

      <Image source={require('../../assets/widget/fold.png')} style={styles.fold} />

      {android ? (
        <View style={[styles.buttons, { right: hPad - 4, bottom: 12 }]}>
          {flip ? (
            <View style={[styles.circle, { backgroundColor: '#2C2C2C' }]}>
              <Image source={require('../../assets/widget/flip.png')} style={styles.icon} />
            </View>
          ) : null}
          {medium ? (
            <View style={[styles.circle, { backgroundColor: ORANGE }]}>
              <Image source={require('../../assets/widget/next.png')} style={styles.icon} />
            </View>
          ) : null}
        </View>
      ) : (
        <>
          {flip ? (
            <Image source={require('../../assets/widget/flip.png')} style={[styles.iosFlip, { left: hPad }]} />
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
    width: 20,
    height: 20,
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
 * The medium widget on a small piece of "wallpaper", so the dark widget
 * stands out on the app's dark pages.
 */
export function WidgetShowcase({ card, mode, style }) {
  return (
    <LinearGradient
      colors={['#F98A21', '#C9512A', '#4A2340']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[showcaseStyles.wallpaper, style]}
    >
      <WidgetPreview card={card} mode={mode} size="medium" />
    </LinearGradient>
  );
}

const showcaseStyles = StyleSheet.create({
  wallpaper: {
    borderRadius: 26,
    borderCurve: 'continuous',
    overflow: 'hidden',
    padding: 16,
  },
});
