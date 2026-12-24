// Starting a swipe session: every request the swipe screen's first view needs,
// in one place.
//
// DeckDetail starts it the moment a chapter is tapped, while the chapter sheet
// is still closing (prefetchSwipeStart). The swipe screen then takes that
// request instead of starting its own (getSwipeStart). With nothing waiting for
// it (another entry point, or the prefetch went stale) it starts it itself, so
// both paths run the exact same requests.
import {
  openSwipeSession,
  getSwipeClientConfig,
  getTotalLearnedCardsCount,
  getChapterProgressCounts,
} from './CardService';
import { getDeckById } from './DeckService';
import { getFavoriteCardIds } from './FavoriteService';

// Cards in the first page (and in each page after it, SwipeDeckScreen).
export const SWIPE_SESSION_BATCH_LIMIT = 20;

// A prefetch is only handed over this soon after it started; the swipe screen
// normally takes it within a second. Older ones are left to the server.
const PREFETCH_MAX_AGE_MS = 10000;
// The longest a new session start waits for the previous one to settle (below).
const SETTLE_WAIT_MAX_MS = 2000;

// The server keeps one open session per user: a session start deletes the
// user's other sessions. So before a new start, wait for
// - swipes still being saved (otherwise such a swipe finds its session gone
//   and is lost: leaving the swipe screen right after a swipe, or "next
//   chapter" right after the last one), and
// - the previous start request (otherwise one landing after ours deletes ours).
// Capped, so a request that never answers can't hold the next session back.
let settleBeforeNextStart = Promise.resolve();

const waitInQueue = (promise) => {
  const settled = Promise.resolve(promise).then(() => {}, () => {});
  settleBeforeNextStart = Promise.all([settleBeforeNextStart, settled]).then(() => {});
};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The swipe screen hands each swipe's save over here as it starts. */
export const markSwipeSaving = (swipeSaved) => waitInQueue(swipeSaved);

// chapter: undefined → all cards, null → cards without a chapter, object → that chapter.
const startKey = ({ userId, deckId, chapter }) => {
  const scope = chapter === undefined ? 'all' : chapter === null ? 'unassigned' : chapter.id;
  return `${userId}|${deckId}|${scope}`;
};

/**
 * Opens the session and loads what the first view needs, in parallel.
 * Resolves to [opened, swipeConfig, learnedCount, chapterCounts, deckData, favCardIds].
 */
const loadSwipeStart = ({ userId, deckId, chapter, withLearnedCount = true }) => {
  const previous = settleBeforeNextStart;
  const result = (async () => {
    await Promise.race([previous, delay(SETTLE_WAIT_MAX_MS)]);
    const chapterId = chapter == null ? null : chapter.id;
    const unassignedOnly = chapter === null;
    // The counters' starting point; a failure only leaves them at 0.
    const progressScope = chapter === undefined ? undefined : chapterId;
    return Promise.all([
      openSwipeSession({ deckId, chapterId, unassignedOnly, limit: SWIPE_SESSION_BATCH_LIMIT }),
      getSwipeClientConfig(),
      withLearnedCount ? getTotalLearnedCardsCount(userId) : null,
      getChapterProgressCounts(userId, deckId, progressScope).catch(() => null),
      getDeckById(deckId),
      getFavoriteCardIds(userId),
    ]);
  })();
  waitInQueue(result);
  return result;
};

// The one prefetch waiting to be taken (one session per user, so one is enough).
let pending = null; // { key, promise, at }

const isFresh = (entry, key) => entry != null && entry.key === key && Date.now() - entry.at < PREFETCH_MAX_AGE_MS;

/**
 * Starts the session ahead of navigating to the swipe screen. Starting the same
 * one again while it is still fresh does nothing.
 */
export const prefetchSwipeStart = ({ userId, deckId, chapter }) => {
  if (!userId || !deckId) return;
  const key = startKey({ userId, deckId, chapter });
  if (isFresh(pending, key)) return;
  const promise = loadSwipeStart({ userId, deckId, chapter });
  // Errors are handled by whoever takes it; none is left unhandled meanwhile.
  promise.catch(() => {});
  pending = { key, promise, at: Date.now() };
};

/**
 * For the swipe screen: the prefetched start if one matches, otherwise a new
 * one. A prefetch is handed over once. If it failed, the start is tried once
 * more from here.
 */
export const getSwipeStart = ({ userId, deckId, chapter, withLearnedCount = true }) => {
  const key = startKey({ userId, deckId, chapter });
  const entry = pending;
  pending = null;
  if (isFresh(entry, key)) {
    return entry.promise.catch(() => loadSwipeStart({ userId, deckId, chapter, withLearnedCount }));
  }
  return loadSwipeStart({ userId, deckId, chapter, withLearnedCount });
};
