import AsyncStorage from '@react-native-async-storage/async-storage';

// Streak = consecutive days with at least one card studied (get_activity_summary).
// Badges are earned by the longest streak ever (best_streak), so they stay
// when a streak breaks. Their colours go once round the colour wheel, from the
// app's orange to gold (next to orange again) at a year.

/** Days of activity the Streak page and the Profile card load (one request, one cache). */
export const STREAK_DAYS = 366;

export const STREAK_BADGES = [
  { days: 3, color: '#F98A21', medal: require('../assets/images/streak/medal-3.webp'), flame: require('../assets/images/streak/flame-3.webp') },
  { days: 7, color: '#E0401A', medal: require('../assets/images/streak/medal-7.webp'), flame: require('../assets/images/streak/flame-7.webp') },
  { days: 14, color: '#D93A72', medal: require('../assets/images/streak/medal-14.webp'), flame: require('../assets/images/streak/flame-14.webp') },
  { days: 30, color: '#7C4DDB', medal: require('../assets/images/streak/medal-30.webp'), flame: require('../assets/images/streak/flame-30.webp') },
  { days: 60, color: '#2F6FE0', medal: require('../assets/images/streak/medal-60.webp'), flame: require('../assets/images/streak/flame-60.webp') },
  { days: 100, color: '#12A9C6', medal: require('../assets/images/streak/medal-100.webp'), flame: require('../assets/images/streak/flame-100.webp') },
  { days: 200, color: '#2DA84E', medal: require('../assets/images/streak/medal-200.webp'), flame: require('../assets/images/streak/flame-200.webp') },
  { days: 365, color: '#F2B81F', medal: require('../assets/images/streak/medal-365.webp'), flame: require('../assets/images/streak/flame-365.webp') },
];
export const LOCKED_MEDAL = require('../assets/images/streak/medal-locked.webp');
const OFF_FLAME = require('../assets/images/streak/flame-locked.webp');

/** Image sizes (width / height) of the renders. */
export const MEDAL_RATIO = 207 / 192;
export const FLAME_RATIO = 471 / 360;

/** Index of the highest badge reached with `days`, or -1. */
export function badgeIndexFor(days) {
  let index = -1;
  STREAK_BADGES.forEach((badge, i) => {
    if ((days || 0) >= badge.days) index = i;
  });
  return index;
}

/** The big flame: the colour of the last badge reached in the current streak (orange before the first, grey at 0). */
export function streakFlame(streak) {
  if (!streak) return { image: OFF_FLAME, color: '#8C8C8C' };
  const badge = STREAK_BADGES[Math.max(0, badgeIndexFor(streak))];
  return { image: badge.flame, color: badge.color };
}

// ─── Dates ('YYYY-MM-DD' as the server sends them, in the user's time zone) ───

/** 'YYYY-MM-DD' -> local Date (no UTC shift). */
export function parseDay(value) {
  const [y, m, d] = String(value || '').split('-').map(Number);
  return y ? new Date(y, m - 1, d) : new Date();
}
export function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function addDays(date, count) {
  const next = new Date(date);
  next.setDate(next.getDate() + count);
  return next;
}
/** Monday of the week `date` is in. */
export function weekStart(date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}
/** Short weekday name ("Pzt", "Mon"), without a trailing dot. */
export function weekdayShort(date, language) {
  try {
    const name = date.toLocaleDateString(language, { weekday: 'short' }).replace(/\.$/, '');
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return String(date.getDay());
  }
}

// ─── New badge marks ───
// Two marks per user on this device: the completion screen's "new badge" card
// and the Streak page's pop. A missing mark is set to the current badge
// without a show, so badges earned before this version are not celebrated.

const markKey = (kind, userId) => `streak_badge_${kind}_${userId}`;

/** Set any missing mark to the current badge (Home calls it with each summary). */
export async function syncBadgeMarks(userId, bestStreak) {
  if (!userId || bestStreak == null) return;
  const index = badgeIndexFor(bestStreak);
  try {
    await Promise.all(['celebrated', 'seen'].map(async (kind) => {
      const key = markKey(kind, userId);
      if ((await AsyncStorage.getItem(key)) == null) await AsyncStorage.setItem(key, String(index));
    }));
  } catch {
    // only a missed celebration
  }
}

/**
 * The badge earned since this mark was last moved (its index), or null; moves
 * the mark. kind: 'celebrated' (completion screen) or 'seen' (Streak page).
 */
export async function takeNewBadge(userId, bestStreak, kind) {
  if (!userId || bestStreak == null) return null;
  const index = badgeIndexFor(bestStreak);
  try {
    const key = markKey(kind, userId);
    const stored = await AsyncStorage.getItem(key);
    if (stored == null || Number(stored) !== index) await AsyncStorage.setItem(key, String(index));
    return stored != null && index > Number(stored) ? index : null;
  } catch {
    return null;
  }
}
