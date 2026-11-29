import AsyncStorage from '@react-native-async-storage/async-storage';
import { queryClient, invalidateQueriesForCacheKey, clearQueryCache, PERSIST_MAX_AGE } from '../lib/queryClient';

const SWIPE_TUTORIAL_STORAGE_KEY = 'knowia_seen_swipe_tutorial';

// Profile cache (cache-first in ProfileScreen). Lists and the other service
// caches live in TanStack Query: see cachedQuery below and lib/queryClient.js.
const CACHE_DURATIONS = {
  PROFILE: 7 * 24 * 60 * 60 * 1000,         // 1 hafta (mutation: EditProfile çıkışında)
};

export const hasSeenSwipeTutorial = async () => {
  try {
    return (await AsyncStorage.getItem(SWIPE_TUTORIAL_STORAGE_KEY)) === 'true';
  } catch (error) {
    console.error('Error getting swipe tutorial state:', error);
    return false;
  }
};

export const markSwipeTutorialSeen = async () => {
  try {
    await AsyncStorage.setItem(SWIPE_TUTORIAL_STORAGE_KEY, 'true');
  } catch (error) {
    console.error('Error saving swipe tutorial state:', error);
  }
};

/**
 * Profil bilgilerini cache'le
 * @param {string} userId - Kullanıcı ID'si
 * @param {object} profileData - Profil verisi
 */
export const cacheProfile = async (userId, profileData) => {
  try {
    const cacheKey = `profile_${userId}`;
    const cacheData = {
      data: profileData,
      timestamp: Date.now(),
    };
    await AsyncStorage.setItem(cacheKey, JSON.stringify(cacheData));
  } catch (error) {
    console.error('Error caching profile:', error);
  }
};

/**
 * Cache'den profil bilgilerini yükle
 * @param {string} userId - Kullanıcı ID'si
 * @returns {object|null} - Cache'lenmiş profil verisi veya null
 */
export const getCachedProfile = async (userId) => {
  try {
    const cacheKey = `profile_${userId}`;
    const cached = await AsyncStorage.getItem(cacheKey);
    
    if (cached) {
      const cacheData = JSON.parse(cached);
      const cacheAge = Date.now() - (cacheData.timestamp || 0);
      
      // Cache süresi dolmamışsa
      if (cacheAge < CACHE_DURATIONS.PROFILE) {
        return cacheData.data;
      } else {
        // Süresi dolmuşsa cache'i temizle
        await AsyncStorage.removeItem(cacheKey);
      }
    }
    
    return null;
  } catch (error) {
    console.error('Error getting cached profile:', error);
    return null;
  }
};

/** Drop the cached profile (after a profile change). */
export const clearUserCache = async (userId) => {
  try {
    await AsyncStorage.removeItem(`profile_${userId}`);
  } catch (error) {
    console.error('Error clearing user cache:', error);
  }
};

// ─── Genel Cache Helper'ları ───

/**
 * Read-through cache on TanStack Query (RAM, de-duplicated requests). Fresh
 * data (younger than staleTime) comes back without a request; otherwise
 * fetcher runs. persist = also kept on disk for a cold start (small entry
 * point data only; card lists stay in RAM). invalidateCache(prefix) marks
 * every key starting with prefix stale. A copy is returned, so callers may
 * mutate the result without touching the cache.
 */
export const cachedQuery = async (cacheKey, fetcher, { staleTime, force = false, persist = true } = {}) => {
  const data = await queryClient.fetchQuery({
    queryKey: ['kv', cacheKey],
    queryFn: async () => {
      const result = await fetcher();
      return result === undefined ? null : result;
    },
    staleTime: force ? 0 : staleTime,
    gcTime: persist ? PERSIST_MAX_AGE : undefined,
    meta: persist ? { persist: true } : undefined,
  });
  return data == null ? data : JSON.parse(JSON.stringify(data));
};

/**
 * Mark cachedQuery entries starting with prefix stale (RAM only, no request
 * now): the next read fetches them. For changes that only touch a field shown
 * in cached rows (e.g. a card's favourite / learned state).
 */
export const markCachedQueriesStale = (prefix) => queryClient.invalidateQueries({
  predicate: (q) => q.queryKey[0] === 'kv' && String(q.queryKey[1]).startsWith(String(prefix)),
  refetchType: 'none',
});

/**
 * Change cachedQuery entries starting with prefix in place (no request): for
 * a change we know exactly, e.g. one card's favourite flag. Entries stay
 * fresh, so the next read shows the change without refetching the list.
 */
export const patchCachedQueries = (prefix, updater) => queryClient.setQueriesData(
  { predicate: (q) => q.queryKey[0] === 'kv' && String(q.queryKey[1]).startsWith(String(prefix)) },
  (data) => (data == null ? data : updater(data)),
);

/**
 * What cachedQuery holds for this key right now, fresh or stale, without a
 * request (a copy), or null. Lets a screen show the last list at once and
 * refresh it silently (stale-while-revalidate).
 */
export const peekCachedQuery = (cacheKey) => {
  const data = queryClient.getQueryData(['kv', cacheKey]);
  return data == null ? null : JSON.parse(JSON.stringify(data));
};

/** Drop one cachedQuery entry (e.g. an incomplete answer that must not be reused). */
export const dropCachedQuery = (cacheKey) => queryClient.removeQueries({ queryKey: ['kv', cacheKey], exact: true });


/**
 * After a change: every cachedQuery entry starting with keyPrefix, and the
 * screen queries tied to it (lib/queryClient.js), turn stale. RAM only, no
 * request and no disk scan; the next read fetches.
 */
export const invalidateCache = async (keyPrefix) => {
  invalidateQueriesForCacheKey(keyPrefix);
};

/** Sign-out / account switch: no list of the previous user may survive (B6). */
export const clearAllCaches = async () => {
  await clearQueryCache();
  try {
    // the cached profile (profile_<id>) is the only cache still kept outside TanStack
    const allKeys = await AsyncStorage.getAllKeys();
    const keys = allKeys.filter((k) => k.startsWith('profile_'));
    if (keys.length > 0) await AsyncStorage.multiRemove(keys);
  } catch (error) {
    console.error('Error clearing caches:', error);
  }
};

// Before TanStack Query (1.2.0 and older) every list was its own AsyncStorage
// key. Nothing reads or writes those any more: they are removed on the first
// launch of this version, and storage is never scanned for them again.
const LEGACY_CACHE_PREFIXES = [
  'cards_', 'card_detail_', 'deck_', 'discover_', 'chapters_', 'fav_', 'blocked_',
  'progress_', 'languages_', 'categories_', 'mydecks_', 'activity_summary_', 'profile_image_',
];
const LEGACY_CACHE_REMOVED_KEY = 'legacy_cache_removed_v1';

export const removeLegacyCache = async () => {
  try {
    if (await AsyncStorage.getItem(LEGACY_CACHE_REMOVED_KEY)) return;
    const allKeys = await AsyncStorage.getAllKeys();
    const legacyKeys = allKeys.filter((k) => LEGACY_CACHE_PREFIXES.some((p) => k.startsWith(p)));
    if (legacyKeys.length > 0) await AsyncStorage.multiRemove(legacyKeys);
    await AsyncStorage.setItem(LEGACY_CACHE_REMOVED_KEY, '1');
  } catch (error) {
    console.error('Error removing old cache keys:', error);
  }
};
