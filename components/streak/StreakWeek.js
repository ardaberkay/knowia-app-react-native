import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { fontSizes, fonts } from '../../theme/typography';
import { DEFAULT_DAILY_GOAL } from '../../services/ProfileService';
import { parseDay, dayKey, addDays, weekStart, weekdayShort } from '../../services/StreakService';

/**
 * This week, Monday to Sunday (Streak page and the Profile card).
 * A day with cards studied (a streak day): orange with a flame. Today: a ring
 * that fills with the daily goal (and the flame once a card is studied).
 * Earlier days without study: dim; days to come: dashed.
 */
function StreakWeek({ summary, colors, isDarkMode, language, size = 36 }) {
  const days = useMemo(() => {
    const today = parseDay(summary?.today);
    const todayKey = dayKey(today);
    const byDay = {};
    (summary?.days || []).forEach((d) => { byDay[d.day] = d; });
    const start = weekStart(today);
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(start, i);
      const key = dayKey(date);
      const entry = key === todayKey
        ? { swipes: summary?.today_swipes ?? byDay[key]?.swipes ?? 0, goal: summary?.daily_goal ?? byDay[key]?.goal }
        : byDay[key];
      return {
        key,
        label: weekdayShort(date, language),
        isToday: key === todayKey,
        isFuture: date > today,
        studied: (entry?.swipes || 0) > 0,
        ratio: entry?.swipes ? Math.min(1, entry.swipes / Math.max(1, entry.goal || DEFAULT_DAILY_GOAL)) : 0,
      };
    });
  }, [summary?.today, summary?.days, summary?.today_swipes, summary?.daily_goal, language]);

  const dim = isDarkMode ? '#3A3A3A' : '#E6E2D8';
  const stroke = 3;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const iconSize = Math.round(size * 0.47);

  return (
    <View style={styles.row}>
      {days.map((day) => {
        let dot;
        if (day.isToday) {
          dot = (
            <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
              <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
                <Circle cx={size / 2} cy={size / 2} r={r} stroke={dim} strokeWidth={stroke} fill="none" />
                {day.ratio > 0 ? (
                  <Circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    stroke={colors.buttonColor}
                    strokeWidth={stroke}
                    fill="none"
                    strokeLinecap="round"
                    strokeDasharray={`${circumference * day.ratio} ${circumference}`}
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                  />
                ) : null}
              </Svg>
              {day.studied ? <PhosphorIcon icon={ICONS.fire} size={iconSize} color={colors.buttonColor} /> : null}
            </View>
          );
        } else if (day.isFuture) {
          dot = <View style={[styles.dot, { width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderStyle: 'dashed', borderColor: dim }]} />;
        } else {
          dot = (
            <View style={[styles.dot, { width: size, height: size, borderRadius: size / 2, backgroundColor: day.studied ? colors.buttonColor : dim }]}>
              {day.studied ? <PhosphorIcon icon={ICONS.fire} size={iconSize} color="#FFFFFF" /> : null}
            </View>
          );
        }
        return (
          <View key={day.key} style={styles.day}>
            {dot}
            <Text
              style={[styles.label, { color: day.isToday ? colors.text : colors.muted, fontFamily: day.isToday ? fonts.bold : fonts.medium }]}
              numberOfLines={1}
            >
              {day.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

export default React.memo(StreakWeek);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  day: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: fontSizes.caption,
  },
});
