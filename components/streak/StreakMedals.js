import React, { useEffect, useRef } from 'react';
import { View, StyleSheet, Animated } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Image } from '../ui/AppImage';
import { Text } from '../ui/AppText';
import { fontSizes, fonts } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { STREAK_BADGES, LOCKED_MEDAL, MEDAL_RATIO, badgeIndexFor } from '../../services/StreakService';

/**
 * All badges, 4 per row (Streak page): earned ones in colour (by the longest
 * streak), the rest grey; under the next one, how many days are left.
 * popIndex: a badge earned since the page was last opened; it starts grey,
 * then grows into its colour and settles.
 */
export function StreakMedalGrid({ bestStreak, currentStreak, popIndex, colors }) {
  const { t } = useTranslation();
  const earned = badgeIndexFor(bestStreak);
  const next = earned + 1 < STREAK_BADGES.length ? earned + 1 : -1;

  return (
    <View style={styles.grid}>
      {STREAK_BADGES.map((badge, i) => {
        const isEarned = i <= earned;
        let sub = t('streak.dayUnit', { count: badge.days, defaultValue: 'gün' });
        if (i === next) {
          const left = Math.max(1, badge.days - (currentStreak || 0));
          sub = t('streak.daysLeft', { count: left, defaultValue: `${left} gün kaldı` });
        }
        return (
          <View key={badge.days} style={styles.cell}>
            {i === popIndex ? (
              <PoppingMedal source={badge.medal} size={58} />
            ) : (
              <Image source={isEarned ? badge.medal : LOCKED_MEDAL} style={{ width: 58, height: 58 * MEDAL_RATIO }} contentFit="contain" />
            )}
            <Text style={[styles.days, { color: isEarned ? colors.text : colors.muted }]}>{badge.days}</Text>
            <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>{sub}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** One line of all badges, small and without text (Profile card). */
export function StreakMedalRow({ bestStreak, size = 30 }) {
  const earned = badgeIndexFor(bestStreak);
  return (
    <View style={styles.row}>
      {STREAK_BADGES.map((badge, i) => (
        <Image
          key={badge.days}
          source={i <= earned ? badge.medal : LOCKED_MEDAL}
          style={{ width: size, height: size * MEDAL_RATIO }}
          contentFit="contain"
        />
      ))}
    </View>
  );
}

// Grey medal that turns into the earned one: grows past its size, then settles.
function PoppingMedal({ source, size }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const timer = setTimeout(() => {
      triggerHaptic('success');
      Animated.spring(progress, { toValue: 1, friction: 4, tension: 60, useNativeDriver: true }).start();
    }, 450);
    return () => clearTimeout(timer);
  }, [progress]);

  const height = size * MEDAL_RATIO;
  const scale = progress.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.7, 1.25, 1] });
  return (
    <View style={{ width: size, height }}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress.interpolate({ inputRange: [0, 0.5], outputRange: [1, 0], extrapolate: 'clamp' }) }]}>
        <Image source={LOCKED_MEDAL} style={{ width: size, height }} contentFit="contain" />
      </Animated.View>
      <Animated.View style={{ opacity: progress.interpolate({ inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: 'clamp' }), transform: [{ scale }] }}>
        <Image source={source} style={{ width: size, height }} contentFit="contain" />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 14,
  },
  cell: {
    width: '25%',
    alignItems: 'center',
  },
  days: {
    marginTop: 4,
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
  },
  sub: {
    fontSize: fontSizes.caption,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
