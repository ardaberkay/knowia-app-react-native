import { supabase } from '../lib/supabase';

/**
 * One page of decks from the list_decks RPC. Block/hide, category, language,
 * favourites-only, search (Türkçe harf eşitlemeli) and A–Z all run in SQL
 * before paging, so pages are complete and A–Z sorts the whole list.
 * Rows come back in the same shape as DECK_LIST_SELECT (+ chapter_count,
 * is_favorite, favorited_at).
 * Lives outside DeckService so FavoriteService can use it without a
 * DeckService <-> FavoriteService require cycle.
 */
export const listDecksRpc = async ({ category, searchQuery = '', sortBy = 'default', categorySortOrders = [], languageIds = [], favoritesOnly = false, offset = 0, limit = null }) => {
  const pageLimit = typeof limit === 'number' && limit > 0 ? limit : null;
  const { data, error } = await supabase.rpc('list_decks', {
    p_category: category,
    p_search: searchQuery && String(searchQuery).trim() ? String(searchQuery).trim() : null,
    p_sort: sortBy === 'az' ? 'az' : 'default',
    p_category_sort_orders: categorySortOrders?.length ? categorySortOrders : null,
    p_language_ids: languageIds?.length ? languageIds : null,
    p_favorites_only: !!favoritesOnly,
    p_offset: offset || 0,
    p_limit: pageLimit,
  });
  if (error) throw error;
  return data || [];
};
