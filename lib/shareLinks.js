import { Platform, Share } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SHARE_BASE_URL = 'https://www.knowia.online';

const PENDING_LINK_KEY = 'pending_share_link_v1';
const PENDING_LINK_TTL_MS = 15 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_ID_RE = /^[1-9]\d{0,18}$/;

export function isValidEntityId(value) {
  if (value == null) return false;
  const text = String(value).trim();
  return UUID_RE.test(text) || NUMERIC_ID_RE.test(text);
}

/**
 * Only community-shared (`is_shared`) and official (`is_admin_created`) decks
 * may be shared externally via link.
 */
export function isDeckShareable(deck) {
  return Boolean(deck && (deck.is_shared || deck.is_admin_created));
}

export function buildDeckShareUrl(deckId) {
  return `${SHARE_BASE_URL}/deck/${encodeURIComponent(String(deckId).trim())}`;
}

export function buildCardShareUrl(deckId, cardId) {
  return `${buildDeckShareUrl(deckId)}?card=${encodeURIComponent(String(cardId).trim())}`;
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Parses shared Knowia deck/card links into `{ deckId, cardId }`,
 * `{ deckId: null, cardId: null, invalid: true }` (malformed `/deck/...` URL),
 * or `null` (not a deck share link).
 *
 * Accepted forms:
 *   https://www.knowia.online/deck/<deckId>
 *   https://www.knowia.online/deck/<deckId>?card=<cardId>
 *   https://knowia.online/deck/<deckId>?card=<cardId>
 *   knowia://deck/<deckId>
 *   knowia://deck/<deckId>?card=<cardId>
 *
 * Auth links (`knowia://auth/...`), widget links (`knowia://widget-settings`),
 * and non-deck web paths (`/about`, `/policy`, `/download`, ...) return null.
 */
export function parseShareLink(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();
  const rawSegments = parsed.pathname.split('/').filter(Boolean);

  let isDeckRoute = false;
  let deckId = null;

  if (protocol === 'knowia:') {
    if (host === 'deck') {
      isDeckRoute = true;
      deckId = rawSegments.length >= 1 ? safeDecode(rawSegments[0]) : null;
    } else if (!host && rawSegments[0]?.toLowerCase() === 'deck') {
      isDeckRoute = true;
      deckId = rawSegments.length >= 2 ? safeDecode(rawSegments[1]) : null;
    }
  } else if (protocol === 'https:' || protocol === 'http:') {
    if ((host === 'www.knowia.online' || host === 'knowia.online')
      && rawSegments[0]?.toLowerCase() === 'deck') {
      isDeckRoute = true;
      deckId = rawSegments.length >= 2 ? safeDecode(rawSegments[1]) : null;
    }
  } else if (protocol === 'exp:' || protocol === 'exps:') {
    const marker = rawSegments.indexOf('--');
    const appSegments = marker >= 0 ? rawSegments.slice(marker + 1) : rawSegments;
    if (appSegments[0]?.toLowerCase() === 'deck') {
      isDeckRoute = true;
      deckId = appSegments.length >= 2 ? safeDecode(appSegments[1]) : null;
    }
  }

  if (!isDeckRoute) return null;
  if (!isValidEntityId(deckId)) {
    return { deckId: null, cardId: null, invalid: true };
  }

  const rawCardId = parsed.searchParams.get('card');
  const cardId = rawCardId && isValidEntityId(rawCardId) ? rawCardId.trim() : null;

  return { deckId: deckId.trim(), cardId, invalid: false };
}

// ─── Pending deep link (for signed-out / onboarding users) ───

let memoryPendingLink = null;

export async function setPendingShareLink(target) {
  if (!target?.deckId) return;
  const entry = {
    deckId: String(target.deckId),
    cardId: target.cardId ? String(target.cardId) : null,
    savedAt: Date.now(),
  };
  memoryPendingLink = entry;
  try {
    await AsyncStorage.setItem(PENDING_LINK_KEY, JSON.stringify(entry));
  } catch {
    // keep in memory
  }
}

export async function consumePendingShareLink() {
  let entry = memoryPendingLink;
  memoryPendingLink = null;

  if (!entry) {
    try {
      const raw = await AsyncStorage.getItem(PENDING_LINK_KEY);
      if (raw) entry = JSON.parse(raw);
    } catch {
      entry = null;
    }
  }

  try {
    await AsyncStorage.removeItem(PENDING_LINK_KEY);
  } catch {
    // ignore
  }

  if (!entry || !isValidEntityId(entry.deckId)) return null;
  if (entry.savedAt && Date.now() - entry.savedAt > PENDING_LINK_TTL_MS) return null;

  return {
    deckId: String(entry.deckId),
    cardId: entry.cardId && isValidEntityId(entry.cardId) ? String(entry.cardId) : null,
  };
}

export async function clearPendingShareLink() {
  memoryPendingLink = null;
  try {
    await AsyncStorage.removeItem(PENDING_LINK_KEY);
  } catch {
    // ignore
  }
}

// ─── Native Share Sheets ───

function formatDeckTitle(deck) {
  if (!deck?.name) return 'Knowia';
  return deck.to_name ? `${deck.name} → ${deck.to_name}` : deck.name;
}

function truncateText(text, max = 90) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1).trimEnd()}…`;
}

async function openNativeUrlShare({ title, message, url }) {
  if (Platform.OS === 'ios') {
    // iOS attaches `url` as a native NSURL (rich preview, Copy Link, AirDrop)
    // without repeating it inside `message`.
    return Share.share({ message, url });
  }
  return Share.share({
    title,
    message: `${message}\n${url}`,
  });
}

export async function shareDeckLink(deck, t) {
  if (!deck?.id) return null;
  const deckTitle = formatDeckTitle(deck);
  const url = buildDeckShareUrl(deck.id);
  const message = t('share.deckShareMessage', {
    name: deckTitle,
    defaultValue: `Knowia'da "${deckTitle}" destesine göz at:`,
  });
  return openNativeUrlShare({ title: deckTitle, message, url });
}

export async function shareCardLink(deck, card, t) {
  const deckId = deck?.id ?? card?.deck_id;
  if (!deckId || !card?.id) return null;
  const deckTitle = formatDeckTitle(deck);
  const questionPreview = truncateText(card.question, 90);
  const url = buildCardShareUrl(deckId, card.id);
  const message = questionPreview
    ? t('share.cardShareMessage', {
      question: questionPreview,
      deck: deckTitle,
      defaultValue: `"${questionPreview}" — ${deckTitle} (Knowia)`,
    })
    : t('share.deckShareMessage', {
      name: deckTitle,
      defaultValue: `Knowia'da "${deckTitle}" destesine göz at:`,
    });
  return openNativeUrlShare({ title: deckTitle, message, url });
}
