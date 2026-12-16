import React, { useMemo, useState } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { DEFAULT_DAILY_GOAL } from '../../services/ProfileService';
import { STREAK_DAYS, parseDay, dayKey, addDays, weekStart, weekdayShort } from '../../services/StreakService';

const CELL_HEIGHT = 38;
const CIRCLE = 32;

/**
 * Month calendar of the Streak page, Monday first. A goal day: filled orange.
 * A day with cards studied but the goal not met: an orange dot under the date.
 * Days of one streak are joined by a soft orange band (within a week row).
 * Today has a ring. Arrows go back as far as the loaded days reach.
 */
function StreakCalendar({ summary, colors, isDarkMode, language }) {
  const { t } = useTranslation();
  const today = useMemo(() => parseDay(summary?.today), [summary?.today]);
  const [offset, setOffset] = useState(0); // months back from this month

  const byDay = useMemo(() => {
    const map = {};
    (summary?.days || []).forEach((d) => { map[d.day] = d; });
    return map;
  }, [summary?.days]);

  // The oldest month the loaded days reach.
  const oldest = addDays(today, -(STREAK_DAYS - 1));
  const maxOffset = (today.getFullYear() - oldest.getFullYear()) * 12 + today.getMonth() - oldest.getMonth();

  const month = new Date(today.getFullYear(), today.getMonth() - offset, 1);
  let title = `${month.getMonth() + 1}.${month.getFullYear()}`;
  try {
    const name = month.toLocaleDateString(language, { month: 'long', year: 'numeric' });
    title = name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    // keep M.YYYY
  }

  const weekdays = useMemo(() => {
    const monday = weekStart(today);
    return Array.from({ length: 7 }, (_, i) => weekdayShort(addDays(monday, i), language));
  }, [today, language]);

  const todayKey = dayKey(today);
  const studiedOn = (date) => {
    const key = dayKey(date);
    if (key === todayKey) return (summary?.today_swipes ?? byDay[key]?.swipes ?? 0) > 0;
    return (byDay[key]?.swipes || 0) > 0;
  };

  // Weeks of the month: arrays of 7 dates (null outside the month).
  const weeks = useMemo(() => {
    const first = new Date(month);
    const lead = (first.getDay() + 6) % 7;
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const cells = [...Array(lead).fill(null)];
    for (let d = 1; d <= count; d += 1) cells.push(new Date(month.getFullYear(), month.getMonth(), d));
    while (cells.length % 7) cells.push(null);
    const rows = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month.getFullYear(), month.getMonth()]);

  const band = isDarkMode ? 'rgba(249, 138, 33, 0.28)' : 'rgba(249, 138, 33, 0.22)';
  const go = (delta) => {
    const next = Math.min(maxOffset, Math.max(0, offset + delta));
    if (next === offset) return;
    triggerHaptic('selection');
    setOffset(next);
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.cardBackground }]}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => go(1)}
          disabled={offset >= maxOffset}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          style={{ opacity: offset >= maxOffset ? 0.3 : 1 }}
        >
          <PhosphorIcon icon={ICONS.chevronLeft} size={18} color={colors.muted} />
        </TouchableOpacity>
        <Text style={[typography.styles.headline, { color: colors.text }]} numberOfLines={1}>{title}</Text>
        <TouchableOpacity
          onPress={() => go(-1)}
          disabled={offset === 0}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          style={{ opacity: offset === 0 ? 0.3 : 1 }}
        >
          <PhosphorIcon icon={ICONS.chevronRight} size={18} color={colors.muted} />
        </TouchableOpacity>
      </View>

      <View style={styles.week}>
        {weekdays.map((name, i) => (
          <Text key={i} style={[styles.weekday, { color: colors.linkMuted || colors.muted }]} numberOfLines={1}>{name}</Text>
        ))}
      </View>

      {weeks.map((week, w) => (
        <View key={w} style={styles.week}>
          {week.map((date, i) => {
            if (!date) return <View key={i} style={styles.cell} />;
            const key = dayKey(date);
            const isToday = key === todayKey;
            const isFuture = date > today;
            const entry = byDay[key];
            const swipes = isToday ? (summary?.today_swipes ?? entry?.swipes ?? 0) : (entry?.swipes || 0);
            const goal = isToday ? (summary?.daily_goal ?? entry?.goal) : entry?.goal;
            const studied = swipes > 0;
            const goalMet = studied && swipes >= Math.max(1, goal || DEFAULT_DAILY_GOAL);
            const joinLeft = studied && i > 0 && studiedOn(addDays(date, -1)) && week[i - 1];
            const joinRight = studied && i < 6 && studiedOn(addDays(date, 1)) && week[i + 1];
            return (
              <View key={i} style={styles.cell}>
                {joinLeft || joinRight ? (
                  <View
                    style={[
                      styles.band,
                      { backgroundColor: band, left: joinLeft ? 0 : '50%', right: joinRight ? 0 : '50%' },
                    ]}
                  />
                ) : null}
                <View
                  style={[
                    styles.circle,
                    goalMet && { backgroundColor: colors.buttonColor },
                    isToday && !goalMet && { borderWidth: 2, borderColor: colors.text },
                  ]}
                >
                  <Text
                    style={[
                      styles.date,
                      {
                        color: goalMet ? '#FFFFFF' : isFuture ? colors.muted : colors.text,
                        opacity: isFuture ? 0.5 : 1,
                        fontFamily: goalMet || isToday ? fonts.bold : fonts.medium,
                      },
                    ]}
                  >
                    {date.getDate()}
                  </Text>
                  {studied && !goalMet ? <View style={[styles.studiedDot, { backgroundColor: colors.buttonColor }]} /> : null}
                </View>
              </View>
            );
          })}
        </View>
      ))}

      <View style={styles.legend}>
        <View style={styles.legendItem}>
          <View style={[styles.legendSwatch, { backgroundColor: colors.buttonColor }]} />
          <Text style={[styles.legendText, { color: colors.muted }]}>{t('streak.legendGoal', 'Hedef tamam')}</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendSwatch, styles.legendStudied, { borderColor: colors.border }]}>
            <View style={[styles.legendDot, { backgroundColor: colors.buttonColor }]} />
          </View>
          <Text style={[styles.legendText, { color: colors.muted }]}>{t('streak.legendStudied', 'Çalıştı')}</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendSwatch, { borderWidth: 2, borderColor: colors.text }]} />
          <Text style={[styles.legendText, { color: colors.muted }]}>{t('streak.today', 'Bugün')}</Text>
        </View>
      </View>
    </View>
  );
}

export default React.memo(StreakCalendar);

const styles = StyleSheet.create({
  card: {
    borderRadius: 26,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    paddingTop: 14,
    paddingBottom: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingBottom: 10,
  },
  week: {
    flexDirection: 'row',
  },
  weekday: {
    flex: 1,
    textAlign: 'center',
    fontSize: fontSizes.micro,
    fontFamily: fonts.medium,
    paddingBottom: 6,
  },
  cell: {
    flex: 1,
    height: CELL_HEIGHT,
    marginBottom: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  band: {
    position: 'absolute',
    top: (CELL_HEIGHT - CIRCLE) / 2,
    bottom: (CELL_HEIGHT - CIRCLE) / 2,
  },
  circle: {
    width: CIRCLE,
    height: CIRCLE,
    borderRadius: CIRCLE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  date: {
    fontSize: fontSizes.subhead,
  },
  studiedDot: {
    position: 'absolute',
    bottom: 3,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 14,
    rowGap: 6,
    marginTop: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendSwatch: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  legendStudied: {
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 1,
  },
  legendDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
  },
  legendText: {
    fontSize: fontSizes.caption,
  },
});
