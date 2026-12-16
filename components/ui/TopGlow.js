import { Animated, StyleSheet } from 'react-native';
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg';

/**
 * Soft light falling from the top centre (SVG radial gradient), used instead
 * of a full gradient hero (Profile, Streak). `height` bounds it so it never
 * reaches far down; `opacity` may be an Animated value.
 */
export default function TopGlow({ color, strength, height, opacity = 1, id = 'topGlow' }) {
  return (
    <Animated.View pointerEvents="none" style={[styles.glow, { height, opacity }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={id} cx="50%" cy="0%" rx="70%" ry="100%" fx="50%" fy="0%">
            <Stop offset="0" stopColor={color} stopOpacity={strength} />
            <Stop offset="0.5" stopColor={color} stopOpacity={strength * 0.4} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  glow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
});
