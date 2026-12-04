import { supabase } from '../lib/supabase';
import { cachedQuery, invalidateCache } from './CacheService';
import { STALE } from '../lib/queryClient';

/**
 * Engellenen kullanıcı ID'lerini döndürür (blocker_id = userId).
 */
export const getBlockedUserIds = async (userId) => {
  if (!userId) return new Set();
  const { data, error } = await supabase
    .from('blocked_users')
    .select('blocked_id')
    .eq('blocker_id', userId);
  if (error) throw error;
  return new Set((data || []).map((row) => row.blocked_id));
};

/**
 * Gizlenen deste ID'lerini döndürür.
 */
export const getHiddenDeckIds = async (userId) => {
  if (!userId) return new Set();
  const { data, error } = await supabase
    .from('user_hidden_decks')
    .select('deck_id')
    .eq('user_id', userId);
  if (error) throw error;
  return new Set((data || []).map((row) => row.deck_id));
};

/**
 * Engellenen kullanıcıları profil bilgisiyle döndürür (liste ekranları için).
 * @param {string} userId - blocker_id (oturum açan kullanıcı)
 * @returns {Promise<Array<{ id: string, username: string, image_url: string | null }>>}
 */
export const getBlockedUsers = async (userId) => {
  if (!userId) return [];
  // One request: the blocked user's profile comes through the blocked_id
  // foreign key (the table has two keys to profiles, so it is named).
  const { data: rows, error } = await supabase
    .from('blocked_users')
    .select('blocked_id, profile:profiles!blocked_users_blocked_id_fkey(id, username, image_url)')
    .eq('blocker_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (rows || []).map((r) => r.profile).filter(Boolean);
};

/**
 * Gizlenen desteleri deck bilgisiyle döndürür (liste ekranları için).
 * @param {string} userId - user_id
 * @returns {Promise<Array>} Deck objeleri (id, name, description, card_count, image_url, profiles, categories)
 */
export const getHiddenDecks = async (userId) => {
  if (!userId) return [];
  const { data: rows, error } = await supabase
    .from('user_hidden_decks')
    .select(`
      deck_id,
      decks (
        id, name, to_name, description, card_count, user_id,
        profiles (username, image_url),
        categories (id, name, sort_order)
      )
    `)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  if (!rows?.length) return [];
  const deckList = [];
  for (const r of rows) {
    const raw = r.decks ?? r.deck;
    const d = Array.isArray(raw) ? raw[0] : raw;
    if (d && typeof d === 'object' && !Array.isArray(d)) deckList.push({ ...d });
  }
  return deckList;
};

/**
 * Blocked + Hidden ID'lerini cache'li getir (24 saat TTL).
 */
export const getCachedBlockedAndHidden = async (userId) => {
  if (!userId) return [new Set(), new Set()];
  const data = await cachedQuery(`blocked_hidden_${userId}`, async () => {
    const [blocked, hidden] = await Promise.all([getBlockedUserIds(userId), getHiddenDeckIds(userId)]);
    return { blocked: [...blocked], hidden: [...hidden] };
  }, { staleTime: STALE.OWN });
  return [new Set(data?.blocked || []), new Set(data?.hidden || [])];
};

export const blockUser = async (blockerId, blockedId) => {
  if (!blockerId || !blockedId) return;
  const { error } = await supabase
    .from('blocked_users')
    .insert({ blocker_id: blockerId, blocked_id: blockedId });
  if (error) throw error;
  await invalidateCache(`blocked_hidden_${blockerId}`);
};

export const unblockUser = async (blockerId, blockedId) => {
  if (!blockerId || !blockedId) return;
  const { error } = await supabase
    .from('blocked_users')
    .delete()
    .eq('blocker_id', blockerId)
    .eq('blocked_id', blockedId);
  if (error) throw error;
  await invalidateCache(`blocked_hidden_${blockerId}`);
};

export const hideDeck = async (userId, deckId) => {
  if (!userId || !deckId) return;
  const { error } = await supabase
    .from('user_hidden_decks')
    .insert({ user_id: userId, deck_id: deckId });
  if (error) throw error;
  await invalidateCache(`blocked_hidden_${userId}`);
};

export const unhideDeck = async (userId, deckId) => {
  if (!userId || !deckId) return;
  const { error } = await supabase
    .from('user_hidden_decks')
    .delete()
    .eq('user_id', userId)
    .eq('deck_id', deckId);
  if (error) throw error;
  await invalidateCache(`blocked_hidden_${userId}`);
};

/**
 * Bu hedef için kullanıcının daha önce seçtiği şikayet sebeplerini döndürür (reason sütununda text olarak saklanıyor).
 * Aynı madde ile tekrar şikayet engellemek için kullanılır.
 * @param {string} reporterId - profiles.id
 * @param {string} reportType - 'user' | 'deck' | 'card'
 * @param {string} targetId - Hedef id
 * @returns {Promise<string[]>} - reason değerleri (kod veya 'other')
 */
export const getMyReportReasonCodesForTarget = async (reporterId, reportType, targetId) => {
  if (!reporterId || !reportType || !targetId) return [];
  const { data, error } = await supabase
    .from('reports')
    .select('reason')
    .eq('reporter_id', reporterId)
    .eq('report_type', reportType)
    .eq('target_id', targetId);
  if (error) throw error;
  return (data || [])
    .map((r) => {
      if (!r.reason) return null;
      if (r.reason === 'other' || r.reason.startsWith('other:')) return 'other';
      return r.reason;
    })
    .filter(Boolean);
};

/**
 * Kullanıcıyı şikayet et. reason sütununa sebep kodu (text) yazılır; 'other' ise "other: açıklama" saklanır.
 */
export const reportUser = async (reporterId, targetUserId, reasonCode, reasonText) => {
  if (!reporterId || !targetUserId || !reasonCode) return;
  const reason = reasonCode === 'other' && reasonText
    ? `other: ${reasonText}`
    : reasonCode;
  const { error } = await supabase.from('reports').insert({
    reporter_id: reporterId,
    report_type: 'user',
    target_id: targetUserId,
    reason,
  });
  if (error) throw error;
};

/**
 * Desteyi şikayet et.
 */
export const reportDeck = async (reporterId, deckId, reasonCode, reasonText) => {
  if (!reporterId || !deckId || !reasonCode) return;
  const reason = reasonCode === 'other' && reasonText
    ? `other: ${reasonText}`
    : reasonCode;
  const { error } = await supabase.from('reports').insert({
    reporter_id: reporterId,
    report_type: 'deck',
    target_id: deckId,
    reason,
  });
  if (error) throw error;
};

/**
 * Kartı şikayet et.
 */
export const reportCard = async (reporterId, cardId, reasonCode, reasonText) => {
  if (!reporterId || !cardId || !reasonCode) return;
  const reason = reasonCode === 'other' && reasonText
    ? `other: ${reasonText}`
    : reasonCode;
  const { error } = await supabase.from('reports').insert({
    reporter_id: reporterId,
    report_type: 'card',
    target_id: cardId,
    reason,
  });
  if (error) throw error;
  // reported cards leave the lists and the counts (deck and chapter counts)
  await invalidateCache('progress_deck_');
  await invalidateCache('progress_chapters_');
  await invalidateCache('cards_deck_');
};
