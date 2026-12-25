import { useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch as streamingFetch } from 'expo/fetch';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { qk, queryClient, STALE } from '../lib/queryClient';
import { useAuth } from '../contexts/AuthContext';
import { cachedQuery, invalidateCache } from './CacheService';
import { getCategories } from './CategoryService';
import { getLanguages } from './LanguageService';

// Wia: allowance, requests to the `wia` edge function, and saving its cards.
// The chat itself lives in services/WiaChat.js.

// ─── Allowance ───

const STATUS_STALE_MS = 5 * 60 * 1000;
const OFF = { enabled: false, is_plus: false, cards_left: 0, free_cards: 0, weekly_cards: 0, max_cards: 0, renews_at: null };

const fetchStatus = async () => {
  const { data, error } = await supabase.rpc('wia_status');
  // PGRST202: the function isn't on the server (yet) → Wia stays hidden
  if (error?.code === 'PGRST202') return OFF;
  if (error) throw error;
  return data || OFF;
};

/**
 * { enabled, is_plus, cards_left, free_cards, weekly_cards, max_cards, renews_at }.
 * enabled: false hides everything about Wia. The last known value comes from
 * disk, so the tab bar is right from the first frame.
 */
export function useWiaStatus() {
  const { session } = useAuth();
  const userId = session?.user?.id;
  const { data, refetch } = useQuery({
    queryKey: qk.wiaStatus(userId),
    queryFn: fetchStatus,
    enabled: Boolean(userId),
    staleTime: STATUS_STALE_MS,
    meta: { persist: true },
  });
  const refresh = useCallback(() => refetch(), [refetch]);
  return { ...(data || OFF), refresh };
}

/** The cards left that came back with an answer. */
export const setCardsLeft = (userId, cardsLeft) => {
  if (typeof cardsLeft !== 'number') return;
  queryClient.setQueryData(qk.wiaStatus(userId), (prev) => (prev ? { ...prev, cards_left: cardsLeft } : prev));
};

export const refreshWiaStatus = (userId) => queryClient.invalidateQueries({ queryKey: qk.wiaStatus(userId) });

// ─── Consent (asked once per account, before the first message is sent) ───

const consentKey = (userId) => `wia_consent_${userId}`;
export const hasWiaConsent = async (userId) => (await AsyncStorage.getItem(consentKey(userId)).catch(() => null)) === '1';
export const saveWiaConsent = (userId) => AsyncStorage.setItem(consentKey(userId), '1').catch(() => {});

// ─── Requests ───

/** code: 'offline' | 'stopped' | a code from the function (off, busy, no_cards, failed, ...) */
export class WiaError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const FUNCTION_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/wia`;
// The function sends at least an empty line every 10 seconds while it works.
const SILENCE_MS = 40 * 1000;
const NEWLINE = 10;

/**
 * Sends one request and reads the answer, a stream of JSON lines.
 * onEvent gets 'writing' / 'progress' lines ({ type, count }); the 'done' line
 * is returned. Throws WiaError. Aborting `signal` stops the work on the server
 * too, and nothing is taken from the allowance.
 */
export async function askWia(body, { signal, onEvent } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new WiaError('failed');

  const abort = new AbortController();
  const stop = () => abort.abort();
  if (signal?.aborted) throw new WiaError('stopped');
  signal?.addEventListener('abort', stop);
  let silence = null;
  const heard = () => {
    clearTimeout(silence);
    silence = setTimeout(stop, SILENCE_MS);
  };

  let connected = false;
  try {
    heard();
    const response = await streamingFetch(FUNCTION_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    connected = true;
    if (!response.ok || !response.body) throw new WiaError('failed');

    // Lines are cut on the raw bytes: a newline never sits inside a
    // multi-byte letter, so every line decodes cleanly on its own.
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let line = [];
    let result = null;
    const readLine = () => {
      const text = decoder.decode(Uint8Array.from(line)).trim();
      line = [];
      if (!text) return;
      const event = JSON.parse(text);
      if (event.type === 'error') throw new WiaError(event.code || 'failed');
      if (event.type === 'done') result = event;
      else onEvent?.(event);
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      heard();
      for (const byte of value) {
        if (byte === NEWLINE) readLine();
        else line.push(byte);
      }
    }
    readLine();
    if (!result) throw new WiaError('failed');
    return result;
  } catch (e) {
    if (signal?.aborted) throw new WiaError('stopped');
    if (e instanceof WiaError) throw e;
    throw new WiaError(connected ? 'failed' : 'offline');
  } finally {
    clearTimeout(silence);
    signal?.removeEventListener('abort', stop);
  }
}

// ─── Prepared examples on the welcome page (no request, no allowance used) ───

export const getWiaExamples = (language) => cachedQuery(`wia_examples_${language}`, async () => {
  const { data, error } = await supabase
    .from('wia_examples')
    .select('id, title, reply, icon, deck, cards')
    .eq('app_language', language)
    .order('position', { ascending: true })
    .limit(2);
  if (error) throw error;
  return data || [];
}, { staleTime: STALE.SHARED });

// ─── Saving ───

const refreshDeckLists = async (userId, deckId) => {
  await invalidateCache(`mydecks_${userId}`);
  await invalidateCache(`deck_detail_${deckId}`);
  await invalidateCache(`cards_deck_${deckId}`);
  await invalidateCache(`chapters_${deckId}`);
  await invalidateCache(`progress_deck_${deckId}_`);
};

const languageIdFor = (languages, code) => {
  const wanted = String(code || '').toLowerCase();
  if (!wanted) return null;
  const codeOf = (l) => String(l.language_code || '').toLowerCase();
  return (languages.find((l) => codeOf(l) === wanted)
    || languages.find((l) => codeOf(l).split('-')[0] === wanted.split('-')[0]))?.id ?? null;
};

/**
 * Category row and language ids ([front, back]) of a deck Wia planned. The
 * plan only knows the category's order number and language codes; what the
 * person picked on the deck page (languageIds) comes first.
 */
export async function wiaDeckChoices(deck) {
  const [categories, languages] = await Promise.all([getCategories(), getLanguages()]);
  const sides = [languageIdFor(languages, deck.front_lang), languageIdFor(languages, deck.back_lang)].filter(Boolean);
  return {
    category: categories.find((c) => c.sort_order === deck.category) || categories[categories.length - 1] || null,
    languageIds: deck.languageIds || [...new Set(sides)],
  };
}

/** The person's decks that can take cards (shared ones can't), changed last first. */
export const getWiaDecks = async (userId) => {
  const { data, error } = await supabase
    .from('decks')
    .select('id, name, to_name, card_count, categories:categories(sort_order)')
    .eq('user_id', userId)
    .eq('is_admin_created', false)
    .not('is_shared', 'is', true)
    .order('updated_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return data || [];
};

export const getDeckQuestions = async (deckId) => {
  const { data, error } = await supabase
    .from('cards')
    .select('question')
    .eq('deck_id', deckId)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw error;
  return (data || []).map((card) => card.question);
};

/**
 * Saves a proposal: into its deck, or as a new deck. Deck, chapter and cards
 * are written together or not at all. chapterName: they become a chapter with
 * this name. Returns the deck id.
 */
export async function saveWiaCards(userId, { deckId, deck, cards, chapterName }) {
  let details = {};
  if (!deckId) {
    const { category, languageIds } = await wiaDeckChoices(deck);
    details = {
      p_name: deck.name,
      p_to_name: deck.to_name || null,
      p_description: deck.description || null,
      p_category_id: category?.id ?? null,
      p_language_ids: languageIds,
    };
  }
  const { data, error } = await supabase.rpc('wia_save_cards', {
    p_deck_id: deckId || null,
    p_chapters: [cards.map(({ question, answer, example, note }) => ({ question, answer, example, note }))],
    p_make_chapters: Boolean(chapterName),
    p_chapter_names: chapterName ? [chapterName] : null,
    ...details,
  });
  if (error) throw error;
  await refreshDeckLists(userId, data);
  return data;
}

// ─── Report ───

/**
 * Report on a card that is not in any deck yet: the target is the request that
 * made it, the reason carries the code and the card's question.
 */
export const reportWiaCard = async (userId, requestId, code, question) => {
  const { error } = await supabase.from('reports').insert({
    reporter_id: userId,
    report_type: 'card',
    target_id: requestId,
    reason: `other: wia, ${code}, ${String(question || '').slice(0, 200)}`,
  });
  if (error) throw error;
};

// ─── Store products ───
// Filled in with the store library. Until then the sheets say that prices
// can't be shown, and nothing can be bought.
//   plus:  { yearly: { id, price, perMonth, savePercent }, monthly: { id, price, firstPrice } }
//   packs: [{ id, cards, price }]
export const getWiaOffers = async () => null;
export const buyWiaOffer = async () => { throw new WiaError('store'); };
export const restoreWiaPurchases = async () => { throw new WiaError('store'); };
