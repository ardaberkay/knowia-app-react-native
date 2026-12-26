import { supabase } from '../lib/supabase';
import { invalidateCache, cachedQuery, peekCachedQuery } from './CacheService';
import { STALE } from '../lib/queryClient';
import { removeUnusedCardImages } from './StorageService';

const PAGE_SIZE = 50;

// Accent folding shared with the server's norm_search. Keep both lists
// identical to the translate() lists in the norm_search migration.
const FOLD_FROM = 'àáâãäåāăąÀÁÂÃÄÅĀĂĄçćĉċčÇĆĈĊČďđĎĐèéêëēĕėęěÈÉÊËĒĔĖĘĚĝğġģĜĞĠĢĥħĤĦìíîïĩīĭįÌÍÎÏĨĪĬĮĵĴķĶĺļľŀłĹĻĽĿŁñńņňÑŃŅŇòóôõöøōŏőÒÓÔÕÖØŌŎŐŕŗřŔŖŘśŝşšșŚŜŞŠȘţťŧțŢŤŦȚùúûüũūŭůűųÙÚÛÜŨŪŬŮŰŲŵŴýÿŷÝŸŶźżžŹŻŽ';
const FOLD_TO = 'aaaaaaaaaaaaaaaaaaccccccccccddddeeeeeeeeeeeeeeeeeegggggggghhhhiiiiiiiiiiiiiiiijjkkllllllllllnnnnnnnnoooooooooooooooooorrrrrrssssssssssttttttttuuuuuuuuuuuuuuuuuuuuwwyyyyyyzzzzzz';
const FOLD = new Map([...FOLD_FROM].map((ch, i) => [ch, FOLD_TO[i]]));

// Same text rule as the server's norm_search: trim, İ/I/ı → i, accents and
// Turkish letters folded (é → e, ç → c, ş → s ...), lower case.
export const normSearchText = (text) => [...String(text ?? '').normalize('NFC').trim().replace(/[İIı]/g, 'i')]
  .map((ch) => FOLD.get(ch) ?? ch)
  .join('')
  .toLowerCase();

// Words of a search, matched in any order (same as the server).
const searchWords = (text) => normSearchText(text).split(/\s+/).filter(Boolean);

// Exact answer key for the quiz: case and İ/I/ı only, accents kept, so
// "papa" and "papá" stay two different options.
export const normAnswerKey = (text) => String(text ?? '').trim().replace(/[İIı]/g, 'i').toLowerCase();

/**
 * Instant search feedback: while the server answer for a new search is on its
 * way, the cards already on screen are filtered with the same rule, so the
 * list reacts to every key press. The server answer then replaces it.
 * fetchedQuery = the search the current cards were loaded for.
 */
export const filterCardsWhileSearching = (cards, query, fetchedQuery) => {
  const q = normSearchText(query);
  if (!q || q === normSearchText(fetchedQuery)) return cards;
  const words = searchWords(query);
  return cards.filter((card) => {
    const text = normSearchText(`${card.question || ''} ${card.answer || ''}`);
    return words.every((w) => text.includes(w));
  });
};

// The user's own card reports (a short list), filtered here: sending the
// cards' ids with .in() made the URL too long for a whole deck (Bad Request).
const filterReportedCardsForUser = async (cards, userId) => {
  if (!userId || !cards || cards.length === 0) return cards;

  const { data: reports, error } = await supabase
    .from('reports')
    .select('target_id')
    .eq('reporter_id', userId)
    .eq('report_type', 'card');

  if (error) throw error;

  const hiddenIds = new Set((reports || []).map((r) => r.target_id));
  if (hiddenIds.size === 0) return cards;

  return cards.filter((c) => !hiddenIds.has(c.id));
};

/**
 * One page of a deck's (or a chapter's) cards from the list_cards RPC. Reported
 * cards, the learned / unlearned / fav filter and the search run in SQL before
 * paging, so pages are always full and never mix (B5, B7, 3.3).
 * Search ignores case, accents and word order; İ/I/ı/i alike (norm_search).
 * Only the plain first page (no search, no filter, default sort) is cached.
 */
const listCardsRpc = async ({ deckId, scope = 'deck', chapterId = null, filter = null, searchQuery = null, sortBy = 'original', page = 0, pageSize = PAGE_SIZE }) => {
  const { data, error } = await supabase.rpc('list_cards', {
    p_deck_id: deckId,
    p_scope: scope,
    p_chapter_id: chapterId,
    p_filter: filter || null,
    p_search: searchQuery && String(searchQuery).trim() ? String(searchQuery).trim() : null,
    p_sort: sortBy === 'az' ? 'az' : 'original',
    p_offset: page * pageSize,
    p_limit: pageSize,
  });
  if (error) throw error;
  return data || [];
};

const cardsByDeckFirstPageKey = (deckId, userId) => `cards_deck_${deckId}_${userId}_first`;

/** Last loaded plain first page of a deck's cards (even if stale), or null. No request. */
export const peekCardsByDeck = (deckId, userId) => (userId ? peekCachedQuery(cardsByDeckFirstPageKey(deckId, userId)) : null);

export const getCardsByDeck = async (deckId, page = 0, pageSize = PAGE_SIZE, sortBy = 'original', forceRefresh = false, userId = null, filter = null, searchQuery = null) => {
  const hasSearch = !!(searchQuery && String(searchQuery).trim());
  const cacheable = page === 0 && !filter && !hasSearch && sortBy !== 'az' && !!userId;
  const cacheKey = cardsByDeckFirstPageKey(deckId, userId);
  const fetchPage = () => listCardsRpc({ deckId, scope: 'deck', filter, searchQuery, sortBy, page, pageSize });
  if (!cacheable) return fetchPage();
  // RAM only: card lists can be large, they don't go to disk.
  return cachedQuery(cacheKey, fetchPage, { staleTime: STALE.SHARED, force: forceRefresh, persist: false });
};

/**
 * Card pool for the games (multiple choice, matching; practice only): a
 * chapter's cards, or the whole deck's without chapterId. Text fields only
 * (no images); example and note are shown after answering. Reported cards are
 * left out. Capped at 1000 rows (a round uses at most 20).
 */
export const getQuizCardPool = async (deckId, { chapterId = null, userId = null } = {}) => {
  let query = supabase
    .from('cards')
    .select('id, question, answer, example, note')
    .eq('deck_id', deckId)
    .limit(1000);
  if (chapterId) query = query.eq('chapter_id', chapterId);
  const { data, error } = await query;
  if (error) throw error;
  const cards = (data || []).filter((c) => c.question?.trim() && c.answer?.trim());
  if (!userId) return cards;
  return filterReportedCardsForUser(cards, userId);
};

/**
 * Belirtilen kartların chapter_id değerini günceller (bölüme taşıma).
 * @param {string[]} cardIds - Güncellenecek kart id'leri
 * @param {string|null} targetChapterId - Hedef bölüm id (null = atanmamış)
 */
export const updateCardsChapter = async (cardIds, targetChapterId, deckId = null, userId = null) => {
  if (!cardIds || cardIds.length === 0) return;
  const { error } = await supabase
    .from('cards')
    .update({ chapter_id: targetChapterId || null })
    .in('id', cardIds);
  if (error) throw error;
  if (deckId) await invalidateCache(`cards_deck_${deckId}`);
  if (deckId) await invalidateCache(`progress_deck_${deckId}_`);
  if (deckId && userId) await invalidateCache(`progress_chapters_${deckId}_${userId}`);
};

/**
 * Bir bölümdeki (veya atanmamış kartlardaki) aktif filtre/aramaya uyan toplam kart sayısı.
 * list_cards ile aynı filtre, şikayet ve search_match kurallarını kullanır.
 */
export const countChapterCards = async (deckId, chapterId = null, { filter = null, searchQuery = null } = {}) => {
  const { data, error } = await supabase.rpc('count_chapter_cards', {
    p_deck_id: deckId,
    p_chapter_id: chapterId || null,
    p_filter: filter || null,
    p_search: searchQuery && String(searchQuery).trim() ? String(searchQuery).trim() : null,
  });
  if (error) throw error;
  return Number(data || 0);
};

/**
 * Seçili kartları (manuel liste veya tümünü-seç + hariç tutulanlar) tek işlemde
 * hedef bölüme (veya null = atanmamış kartlara) taşır. Taşınan kart sayısını döner.
 */
export const moveChapterCards = async ({
  deckId,
  sourceChapterId = null,
  targetChapterId = null,
  selectAll = false,
  cardIds = [],
  excludedIds = [],
  filter = null,
  searchQuery = null,
  userId = null,
}) => {
  if (!deckId) return 0;
  if (!selectAll && (!cardIds || cardIds.length === 0)) return 0;
  const { data, error } = await supabase.rpc('move_chapter_cards', {
    p_deck_id: deckId,
    p_source_chapter_id: sourceChapterId || null,
    p_target_chapter_id: targetChapterId || null,
    p_select_all: Boolean(selectAll),
    p_card_ids: selectAll ? null : cardIds,
    p_excluded_ids: selectAll && excludedIds?.length ? excludedIds : null,
    p_filter: selectAll ? (filter || null) : null,
    p_search: selectAll && searchQuery && String(searchQuery).trim() ? String(searchQuery).trim() : null,
  });
  if (error) throw error;
  await invalidateCache(`cards_deck_${deckId}`);
  await invalidateCache(`progress_deck_${deckId}_`);
  if (userId) await invalidateCache(`progress_chapters_${deckId}_${userId}`);
  else await invalidateCache(`progress_chapters_${deckId}_`);
  return Number(data || 0);
};

// filter: null | 'learned' | 'unlearned' | 'fav', sortBy: 'original' | 'az'
// A chapter's (or the unassigned cards') plain first page. Under the deck's
// `cards_deck_<id>` prefix, so everything that invalidates the deck's card
// lists (moves, edits, deletes) drops it too. One key per chapter: two
// chapters never share a cached page.
const cardsByChapterFirstPageKey = (deckId, chapterId, userId) =>
  `cards_deck_${deckId}_${userId}_chapter_${chapterId || 'unassigned'}`;

/** Last loaded plain first page of a chapter's cards (even if stale), or null. No request. */
export const peekCardsByChapter = (deckId, chapterId, userId) =>
  (userId ? peekCachedQuery(cardsByChapterFirstPageKey(deckId, chapterId, userId)) : null);

// force: skip a still-fresh cached page (the screen shows the peeked page
// at once and always asks the server for the current one behind it).
export const getCardsByChapter = async (deckId, chapterId, page = 0, pageSize = PAGE_SIZE, userId = null, searchQuery = null, { filter = null, sortBy = 'original', force = false } = {}) => {
  const fetchPage = () => listCardsRpc({
    deckId,
    scope: chapterId ? 'chapter' : 'unassigned',
    chapterId: chapterId || null,
    filter,
    searchQuery,
    sortBy,
    page,
    pageSize,
  });
  const hasSearch = !!(searchQuery && String(searchQuery).trim());
  const cacheable = page === 0 && !filter && !hasSearch && sortBy !== 'az' && !!userId;
  if (!cacheable) return fetchPage();
  // RAM only, like the deck's first page.
  return cachedQuery(cardsByChapterFirstPageKey(deckId, chapterId, userId), fetchPage, { staleTime: STALE.SHARED, force, persist: false });
};

/**
 * Total / learned / learning counts of a deck, a chapter or the unassigned
 * cards in one RPC (card_progress_counts). Reported cards are left out in SQL
 * (B7: no long NOT IN list, no separate reports request).
 */
const progressCountsRpc = async (deckId, scope, chapterId = null) => {
  const { data, error } = await supabase.rpc('card_progress_counts', {
    p_deck_id: deckId,
    p_scope: scope,
    p_chapter_id: chapterId,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) || {};
  const total = Number(row.total || 0);
  const learned = Number(row.learned || 0);
  const learning = Number(row.learning || 0);
  return { total, learned, learning, new: total - learned - learning };
};

export const getChapterProgressCounts = async (userId, deckId, chapterId) => {
  // chapterId anlamları:
  // - undefined  -> Tüm kartlar (chapter filtresi yok)
  // - null       -> Sadece atanmamış kartlar (chapter_id IS NULL)
  // - string/id  -> Belirli bölüm (chapter_id = chapterId)
  if (typeof chapterId === 'undefined') return progressCountsRpc(deckId, 'deck');
  if (chapterId === null) return progressCountsRpc(deckId, 'unassigned');
  return progressCountsRpc(deckId, 'chapter', chapterId);
};

// Random (v4) ids in ascending order.
const ascendingIds = (count) => Array.from({ length: count }, () => (
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  })
)).sort();

/**
 * Saves the cards written on the "Kart Ekle" page in one request: all of them
 * or none. Rows of one request get the same created_at and the lists order
 * those by id, so the ids are given here, in the order the cards were written.
 */
export const createCards = async (deckId, cards) => {
  const ids = ascendingIds(cards.length);
  const { error } = await supabase.from('cards').insert(cards.map((card, i) => ({
    id: ids[i],
    deck_id: deckId,
    question: card.question,
    answer: card.answer,
    example: card.example || null,
    note: card.note || null,
    image: card.image || null,
  })));
  if (error) throw error;
  await invalidateCache(`cards_deck_${deckId}`);
  await invalidateCache(`progress_deck_${deckId}_`);
  await invalidateCache(`progress_chapters_${deckId}_`); // the unassigned count
};

/**
 * Adds many cards in a few requests (CSV import). Rows are sent in batches;
 * a failed batch doesn't stop the others. Returns how many were added and
 * the rows that failed, so the caller can report them and clean up images.
 */
export const importCards = async (deckId, rows, { batchSize = 100, onProgress } = {}) => {
  let inserted = 0;
  const failedRows = [];
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize).map((row) => ({
      deck_id: deckId,
      question: row.question,
      answer: row.answer,
      example: row.example || null,
      note: row.note || null,
      image: row.image || null,
    }));
    const { error } = await supabase.from('cards').insert(batch);
    if (error) {
      if (__DEV__) console.warn('Card batch insert failed:', error.message);
      failedRows.push(...rows.slice(i, i + batchSize));
    } else {
      inserted += batch.length;
    }
    onProgress?.(Math.min(i + batchSize, rows.length));
  }
  if (inserted > 0) {
    await invalidateCache(`cards_deck_${deckId}`);
    await invalidateCache(`progress_deck_${deckId}_`);
    await invalidateCache(`progress_chapters_${deckId}_`);
    await invalidateCache(`deck_detail_${deckId}`);
  }
  return { inserted, failedRows };
};

export const updateCard = async (cardId, cardData) => {
  try {
    // 1. Önce kartın mevcut (eski) halini veritabanından çekiyoruz.
    // Sadece 'image' sütununu çekmek işlemi hızlandırır.
    const { data: existingCard, error: fetchError } = await supabase
      .from('cards')
      .select('image')
      .eq('id', cardId)
      .single(); // Sadece tek bir satır döneceğini biliyoruz

    if (fetchError) throw fetchError;

    const oldImage = existingCard?.image;
    const newImage = cardData.image || null;

    // 4. Kartı veritabanında güncelliyoruz (Senin mevcut kodun)
    const { data, error: updateError } = await supabase
      .from('cards')
      .update({
        question: cardData.question,
        answer: cardData.answer,
        example: cardData.example || null,
        note: cardData.note || null,
        image: newImage,
      })
      .eq('id', cardId)
      .select();

    if (updateError) throw updateError;

    const card = data?.[0] || null;

    // 5. Kayıt başarılı: görsel değiştiyse veya kaldırıldıysa eski dosyayı sil
    if (oldImage && oldImage !== newImage) {
      await removeUnusedCardImages([oldImage]);
    }

    // 6. Önbelleği (Cache) temizliyoruz
    if (card) {
      await invalidateCache(`card_detail_${cardId}`);
      if (card.deck_id) await invalidateCache(`cards_deck_${card.deck_id}`);
      if (card.deck_id) await invalidateCache(`progress_deck_${card.deck_id}_`);
    }

    return card;

  } catch (error) {
    console.error("Kart güncellenirken hata oluştu:", error);
    throw error;
  }
};

/**
 * Kartı siler. deckId verilirse ilgili deste kart listesi cache'i de temizlenir (mutation invalidation).
 */
export const deleteCard = async (cardId, deckId = null) => {
  // 1. Görsel yolu ve deste: deste id'si buradan alınır, çağıran vermese de
  //    o destenin liste önbelleği temizlenir (B9).
  const { data: card, error: fetchError } = await supabase
    .from('cards')
    .select('image, deck_id')
    .eq('id', cardId)
    .single();

  if (fetchError) throw fetchError;

  // 3. Kartı veritabanından siliyoruz (Senin orijinal kodun)
  const { error } = await supabase
    .from('cards')
    .delete()
    .eq('id', cardId);

  if (error) throw error;

  // Kayıt silindi: artık hiçbir kartın kullanmadığı görseli sil
  if (card?.image) await removeUnusedCardImages([card.image]);

  // 4. Önbelleği temizliyoruz (Senin orijinal kodun)
  await invalidateCache(`card_detail_${cardId}`);
  const ownerDeckId = deckId || card?.deck_id;
  if (ownerDeckId) await invalidateCache(`cards_deck_${ownerDeckId}`);
  if (ownerDeckId) await invalidateCache(`progress_deck_${ownerDeckId}_`);
  if (ownerDeckId) await invalidateCache(`progress_chapters_${ownerDeckId}_`);
  await invalidateCache('fav_cards_');
};

export const getCardDetail = async (cardId, forceRefresh = false) => cachedQuery(`card_detail_${cardId}`, async () => {
  const { data, error } = await supabase
    .from('cards')
    .select('id, deck_id, question, answer, image, example, note, created_at')
    .eq('id', cardId)
    .single();
  if (error) throw error;
  return data;
}, { staleTime: STALE.SHARED, force: forceRefresh, persist: false });

/** Whether the current user has previously reported this card (used by deep links). */
export const isCardReportedByUser = async (userId, cardId) => {
  if (!userId || !cardId) return false;
  const { data, error } = await supabase
    .from('reports')
    .select('id')
    .eq('reporter_id', userId)
    .eq('report_type', 'card')
    .eq('target_id', cardId)
    .limit(1)
    .maybeSingle();
  if (error) return false;
  return Boolean(data);
};

// One card's learning state for the user: { status, next_review }, or null
// when it has never been studied.
export const getCardProgress = async (userId, cardId) => {
  if (!userId || !cardId) return null;
  const { data, error } = await supabase
    .from('user_card_progress')
    .select('status, next_review')
    .eq('user_id', userId)
    .eq('card_id', cardId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
};

const toSessionCard = (card) => ({ ...card, id: card.card_id });

/**
 * Opens a swipe session in one request (swipe_session_open): the session id,
 * how many cards it queued and its first cards.
 */
export const openSwipeSession = async ({ deckId, chapterId = null, unassignedOnly = false, limit = 20 }) => {
  const { data, error } = await supabase.rpc('swipe_session_open', {
    p_deck_id: deckId,
    p_chapter_id: chapterId,
    p_unassigned_only: unassignedOnly,
    p_limit: limit,
  });
  if (error) throw error;
  if (!data?.session_id) throw new Error('swipe_session_open returned no session');
  return {
    sessionId: data.session_id,
    targetCount: Number(data.target_count || 0),
    cards: (data.cards || []).map(toSessionCard),
  };
};

/**
 * End-of-session summary in one RPC (swipe_session_summary): cards studied,
 * now learned / learning, and the nearest review of the learning ones.
 */
export const getSwipeSessionCompletionCounts = async (sessionId, userId) => {
  if (!sessionId || !userId) return null;
  const { data, error } = await supabase.rpc('swipe_session_summary', { p_session_id: sessionId });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) || {};
  return {
    studied: Number(row.studied || 0),
    learned: Number(row.learned || 0),
    learning: Number(row.learning || 0),
    nextReview: row.next_review_at ? { at: row.next_review_at, count: Number(row.next_review_count || 0) } : null,
  };
};

export const getChapterFutureReviewSummary = async (userId, deckId, chapterId) => {
  if (!userId || !deckId || !chapterId) return { nearest: null, farthest: null };
  const { data, error } = await supabase.rpc('chapter_future_reviews', {
    p_deck_id: deckId,
    p_chapter_id: chapterId,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.nearest_at) return { nearest: null, farthest: null };
  return {
    nearest: { at: row.nearest_at, count: Number(row.nearest_count || 0) },
    farthest: { at: row.farthest_at },
  };
};

export const getSwipeSessionNextCards = async ({
  sessionId,
  afterSortKey = null,
  afterQueueId = null,
  currentSortKey = null,
  currentQueueId = null,
  limit = 20,
}) => {
  const { data, error } = await supabase.rpc('swipe_session_next_cards', {
    p_session_id: sessionId,
    p_after_sort_key: afterSortKey,
    p_after_queue_id: afterQueueId,
    p_current_sort_key: currentSortKey,
    p_current_queue_id: currentQueueId,
    p_limit: limit,
  });
  if (error) throw error;
  return (data || []).map(toSessionCard);
};

export const recordSwipeSessionSwipe = async ({
  sessionId,
  cardId,
  direction,
  skipMinutes = null,
}) => {
  const { data, error } = await supabase.rpc('swipe_session_record_swipe', {
    p_session_id: sessionId,
    p_card_id: cardId,
    p_direction: direction,
    p_skip_minutes: skipMinutes,
  });
  if (error) throw error;
  return data;
};

export const undoLastSwipe = async ({ sessionId }) => {
  const { data, error } = await supabase.rpc('swipe_session_undo_last_swipe', {
    p_session_id: sessionId,
  });
  if (error) throw error;
  return data;
};

// Server-side swipe settings (public.swipe_config). Read once per app run; the
// defaults match the config so an older database still behaves the same.
const SWIPE_CLIENT_CONFIG_DEFAULTS = { left_delay_seconds: 60, undo_limit: 10 };
let swipeClientConfigPromise = null;
export const getSwipeClientConfig = () => {
  if (!swipeClientConfigPromise) {
    swipeClientConfigPromise = supabase
      .rpc('swipe_client_config')
      .then(({ data, error }) => (error || !data ? SWIPE_CLIENT_CONFIG_DEFAULTS : { ...SWIPE_CLIENT_CONFIG_DEFAULTS, ...data }))
      .catch(() => SWIPE_CLIENT_CONFIG_DEFAULTS)
      .then((cfg) => {
        if (cfg === SWIPE_CLIENT_CONFIG_DEFAULTS) swipeClientConfigPromise = null; // retry next time
        return cfg;
      });
  }
  return swipeClientConfigPromise;
};

export const endSwipeSession = async ({ sessionId }) => {
  if (!sessionId) return null;
  const { data, error } = await supabase.rpc('swipe_session_end', {
    p_session_id: sessionId,
  });
  if (error) throw error;
  return data;
};

// Deck totals (learned / learning / new) are cached (RAM + disk), so DeckDetail
// shows the last numbers at once. Swipe, card add / delete and reports
// invalidate them (progress_deck_<deck>_…).
const deckProgressKey = (deckId, userId) => `progress_deck_${deckId}_${userId}`;
export const getDeckProgressCounts = async (userId, deckId, forceRefresh = false) => (userId
  ? cachedQuery(deckProgressKey(deckId, userId), () => progressCountsRpc(deckId, 'deck'), { staleTime: STALE.SHARED, force: forceRefresh })
  : progressCountsRpc(deckId, 'deck'));

/** Last known deck totals (even if stale), or null. No request. */
export const peekDeckProgressCounts = (userId, deckId) => (userId ? peekCachedQuery(deckProgressKey(deckId, userId)) : null);

export const getTotalLearnedCardsCount = async (userId) => {
  if (!userId) return 0;
  const { count, error } = await supabase
    .from('user_card_progress')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('status', 'learned');

  if (error) throw error;
  return count || 0;
};
