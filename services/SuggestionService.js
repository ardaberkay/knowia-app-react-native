import { supabase } from '../lib/supabase';
import { cachedQuery, patchCachedQueries, peekCachedQuery } from './CacheService';
import { STALE } from '../lib/queryClient';
import { withKnowiaAuthors } from './DeckService';

// "Sana Özel" on Keşfet: the server picks a few decks per person and day and
// keeps the list for that day (get_deck_suggestions). Answer:
//   status: 'ready' | 'ask_topics' (new person) | 'ask_languages' (nothing in
//           their languages) | 'done' (all of today's decks seen)
//   decks, topics (category sort_orders), language_ids, language_options

const cacheKey = (userId) => `deck_suggestions_${userId}`;

/** Today by the person's own clock, YYYY-MM-DD. */
const today = () => {
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

const answer = (data, day) => ({ ...data, day, decks: withKnowiaAuthors(data?.decks) });

/** Today's last loaded answer, or null. No request. */
export const peekDeckSuggestions = (userId) => {
  const cached = userId ? peekCachedQuery(cacheKey(userId)) : null;
  return cached?.day === today() ? cached : null;
};

export const getDeckSuggestions = (userId, { refresh = false } = {}) => cachedQuery(cacheKey(userId), async () => {
  const day = today();
  const { data, error } = await supabase.rpc('get_deck_suggestions', { p_day: day, p_refresh: refresh });
  if (error) throw error;
  return answer(data, day);
  // always asked again: studying or liking a deck elsewhere takes it off the list
}, { staleTime: STALE.OWN, force: true });

/** topics / languageIds: null = leave as it is. Answers with the new list. */
export const saveSuggestionSettings = async (userId, { topics = null, languageIds = null }) => {
  const day = today();
  const { data, error } = await supabase.rpc('save_deck_suggestion_settings', {
    p_topics: topics, p_language_ids: languageIds, p_day: day,
  });
  if (error) throw error;
  const next = answer(data, day);
  patchCachedQueries(cacheKey(userId), () => next);
  return next;
};

/** Takes a deck off the cached list (it was skipped or liked). */
export const dropCachedSuggestion = (userId, deckId) => patchCachedQueries(cacheKey(userId), (data) => {
  const decks = (data.decks || []).filter((d) => d.id !== deckId);
  return { ...data, decks, status: data.status === 'ready' && !decks.length ? 'done' : data.status };
});

/** ✕: the deck isn't suggested for 30 days. */
export const skipDeckSuggestion = async (deckId) => {
  const { error } = await supabase.rpc('skip_deck_suggestion', { p_deck_id: deckId });
  if (error) throw error;
};
