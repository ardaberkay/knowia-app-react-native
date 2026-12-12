// Home screen and Lock Screen widgets (widgets/).
//
// Widgets never fetch anything. The app builds a pack of up to 50 cards from
// the decks the user picked and hands it over:
//   - iOS: a timeline, one card per 30 minutes, the pack repeated for about
//     two weeks, so the widget keeps changing while the app stays closed.
//   - Android: the whole pack plus an index. A background task moves the
//     index about every 30 minutes; the widget's Next button moves it at once.
//
// The pack is rebuilt every time the user leaves the app (AppState
// 'background'), when the deck selection or a widget setting changes, and on
// launch when the last one is old. Order of cards (widget_card_pack RPC):
// due learning cards, then new cards, then other learning cards; cards shown
// in the last 24 hours go to the end of their group.
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { widgetsDirectory } from 'expo-widgets';
import { supabase } from '../lib/supabase';
import i18n from '../lib/i18n';
import KnowiaCardWidget from '../widgets/KnowiaCardWidget';
import KnowiaStreakWidget from '../widgets/KnowiaStreakWidget';

export const WIDGET_MAX_DECKS = 20;
const PACK_SIZE = 50;
const SLOT_MS = 30 * 60 * 1000;
const TIMELINE_DAYS = 7; // the background task extends it while the app stays closed
const REBUILD_ON_LAUNCH_MS = 6 * 60 * 60 * 1000;
const RECENT_MS = 24 * 60 * 60 * 1000;
const BACKGROUND_TASK = 'knowia-widget-rotate';

const decksKey = (userId) => `widget_decks_${userId}`;
const settingsKey = (userId) => `widget_settings_${userId}`;
const PACK_KEY = 'widget_pack'; // { userId, builtAt, startedAt, ids, log, cards (Android) }

const DEFAULT_SETTINGS = { mode: 'open', color: 'dark', useLearned: false };
/** Widget colours (keys of the palette in widgets/KnowiaCardWidget.*). */
export const WIDGET_COLORS = ['dark', 'navy', 'plum', 'forest', 'cream'];
// Settings that only change how the same cards look (no new pack needed).
const LOOK_KEYS = ['mode', 'color'];

// ─── Listeners (Settings screen, deck detail menu) ───

const listeners = new Set();
/** Called with no arguments whenever the deck list or a setting changes. */
export function subscribeWidgetChanges(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const notify = () => listeners.forEach((l) => { try { l(); } catch { /* ignore */ } });

// ─── Deck selection and settings (stored on the device, per user) ───

// Last values read or written, so screens can draw at once (no empty frame).
const memory = { decks: {}, settings: {}, previewCard: null };

/** Decks shown in the widget: [{ id, name }], in the order they were added. */
export async function getWidgetDecks(userId) {
  if (!userId) return [];
  try {
    const raw = await AsyncStorage.getItem(decksKey(userId));
    const list = raw ? JSON.parse(raw) : [];
    const decks = Array.isArray(list) ? list.filter((d) => d && d.id) : [];
    memory.decks[userId] = decks;
    return decks;
  } catch {
    return [];
  }
}

/** The last known deck list without waiting (null if not read yet). */
export const peekWidgetDecks = (userId) => (userId ? memory.decks[userId] ?? null : null);
/** The last known settings without waiting (null if not read yet). */
export const peekWidgetSettings = (userId) => (userId ? memory.settings[userId] ?? null : null);
/** The last card the widget showed, without waiting (null if not read yet). */
export const peekWidgetPreviewCard = () => memory.previewCard;

/** What the widget shows now: 'card', 'allLearned', 'empty', or null if not built yet. */
export async function getWidgetPackState(userId) {
  const pack = await readPack();
  if (!pack || pack.userId !== userId) return null;
  const state = pack.state || (pack.cards?.length ? 'card' : 'empty');
  memory.packState = state;
  return state;
}
export const peekWidgetPackState = () => memory.packState ?? null;

/** An example card for previews when the widget has no card yet. */
export const sampleWidgetCard = () => ({
  deck: 'KNOWIA',
  q: 'Serendipity',
  a: i18n.t('widget.sampleAnswer', 'Hoş bir tesadüf'),
  ex: 'Finding this café was pure serendipity.',
  tr: i18n.t('widget.sampleExample', 'Bu kafeyi bulmak tam bir tesadüftü.'),
  md: { q: 1, a: 1, ex: true },
});

/**
 * The card the widget shows now, { deck, q, a, ex, tr }, or null when it
 * shows none (no decks, not built yet). For previews in the app.
 */
export async function getWidgetPreviewCard(userId) {
  const pack = await readPack();
  let card = null;
  if (pack?.userId === userId && pack.cards?.length && pack.startedAt) {
    const slot = Math.max(0, Math.floor((Date.now() - pack.startedAt) / SLOT_MS));
    const c = pack.cards[slot % pack.cards.length];
    card = { deck: c.deck, q: c.q, a: c.a, ex: c.ex, tr: c.tr, md: c.md };
  }
  memory.previewCard = card;
  return card;
}

export async function isDeckInWidget(userId, deckId) {
  const decks = await getWidgetDecks(userId);
  return decks.some((d) => d.id === deckId);
}

/**
 * Adds or removes a deck. Returns false when adding would go past
 * WIDGET_MAX_DECKS (nothing changes then), true otherwise.
 */
export async function setDeckInWidget(userId, deck, inWidget) {
  if (!userId || !deck?.id) return false;
  const decks = await getWidgetDecks(userId);
  const has = decks.some((d) => d.id === deck.id);
  let next = decks;
  if (inWidget && !has) {
    if (decks.length >= WIDGET_MAX_DECKS) return false;
    next = [...decks, { id: deck.id, name: deck.name || '' }];
  } else if (!inWidget && has) {
    next = decks.filter((d) => d.id !== deck.id);
  } else if (inWidget && has && deck.name) {
    // keep the stored name fresh after a rename
    next = decks.map((d) => (d.id === deck.id ? { ...d, name: deck.name } : d));
  }
  await AsyncStorage.setItem(decksKey(userId), JSON.stringify(next));
  memory.decks[userId] = next;
  prepared = null;
  notify();
  refreshWidgets({ force: true });
  return true;
}

export async function getWidgetSettings(userId) {
  if (!userId) return { ...DEFAULT_SETTINGS };
  try {
    const raw = await AsyncStorage.getItem(settingsKey(userId));
    const settings = { ...DEFAULT_SETTINGS, ...(raw ? JSON.parse(raw) : null) };
    memory.settings[userId] = settings;
    return settings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function setWidgetSettings(userId, patch) {
  if (!userId) return;
  const current = await getWidgetSettings(userId);
  memory.settings[userId] = { ...current, ...patch };
  await AsyncStorage.setItem(settingsKey(userId), JSON.stringify(memory.settings[userId]));
  const onlyLook = Object.keys(patch).every((key) => LOOK_KEYS.includes(key));
  if (onlyLook) {
    // Same cards, only shown differently: re-send the current pack.
    const look = { mode: memory.settings[userId].mode, color: memory.settings[userId].color };
    if (prepared?.result?.settings) prepared.result.settings = { ...prepared.result.settings, ...look };
    notify();
    resendPack(look).catch((e) => console.warn('Widget güncellenemedi:', e?.message || e));
    return;
  }
  prepared = null;
  notify();
  refreshWidgets({ force: true });
}

// ─── Text fitting ───
//
// A widget can't measure its text, so lines are estimated from the number
// of characters a line holds in each widget (wide CJK characters count twice).
// Home widgets have 5 lines under the deck name: the question takes up to 3,
// the answer what is left (at least 1, at most 3); the example sentence and
// its translation need 2 more and only show when question + answer fit in 3.
// The Lock Screen widget has 3 lines: question up to 2, answer the rest, the
// example only when both fit in one line each.

const CHARS = {
  sm: { q: 13, a: 17 },
  md: { q: 26, a: 36 },
  lk: { q: 19, a: 21 },
};

function textWidth(text) {
  let w = 0;
  for (const ch of String(text || '')) {
    w += ch.codePointAt(0) >= 0x2e80 ? 2 : 1;
  }
  return w;
}

function lineCount(text, perLine) {
  const parts = String(text || '').split('\n');
  return parts.reduce((sum, part) => sum + Math.max(1, Math.ceil(textWidth(part) / perLine)), 0);
}

function fitHome(card, chars) {
  const q = Math.min(3, lineCount(card.q, chars.q));
  const a = Math.max(1, Math.min(3, lineCount(card.a, chars.a), 5 - q));
  return { q, a, ex: !!card.ex && q + a <= 3 };
}

function fitLock(card, chars) {
  const q = Math.min(2, lineCount(card.q, chars.q));
  const a = Math.max(1, Math.min(2, lineCount(card.a, chars.a), 3 - q));
  return { q, a, ex: !!card.ex && q === 1 && a === 1 };
}

const oneLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();

function toWidgetCard(row) {
  const card = {
    id: row.id,
    q: String(row.question || '').trim(),
    a: String(row.answer || '').trim(),
    ex: oneLine(row.example),
    tr: oneLine(row.note),
    deck: String(row.deck_name || '').toLocaleUpperCase(i18n.language || undefined),
  };
  card.sm = fitHome(card, CHARS.sm);
  card.md = fitHome(card, CHARS.md);
  card.lk = fitLock(card, CHARS.lk);
  return card;
}

// ─── Images (fold, logo, Android buttons) ───
//
// Widgets can only read files in the shared widgets directory, so the
// bundled PNGs are copied there once.

const IMAGES = {
  fold: require('../assets/widget/fold.png'),
  logo: require('../assets/widget/logo.png'),
  next: require('../assets/widget/next.png'),
  flip: require('../assets/widget/flip.png'),
  glow: require('../assets/widget/glow.png'),
  mark: require('../assets/widget/mark.png'),
};
let imageUris = null;

async function ensureImages() {
  if (imageUris) return imageUris;
  if (!widgetsDirectory) return {};
  const uris = {};
  for (const [name, module] of Object.entries(IMAGES)) {
    try {
      const target = new File(widgetsDirectory, `knowia_${name}_v16.png`);
      if (!target.exists) {
        const asset = Asset.fromModule(module);
        await asset.downloadAsync();
        await new File(asset.localUri || asset.uri).copy(target, { overwrite: true });
      }
      uris[name] = target.uri;
    } catch (e) {
      console.warn('Widget görseli kopyalanamadı:', name, e?.message || e);
    }
  }
  imageUris = uris;
  return uris;
}

// ─── Pack ───

async function readPack() {
  try {
    const raw = await AsyncStorage.getItem(PACK_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Cards the widget showed in the last 24 hours, as [[id, shownAt], ...]: the
 * stored pack's own slots plus the history it carried from earlier packs.
 */
function shownLog(pack, userId, now) {
  if (!pack || pack.userId !== userId) return [];
  const since = now - RECENT_MS;
  const log = new Map();
  for (const [id, at] of pack.log || []) {
    if (at >= since) log.set(id, at);
  }
  const n = pack.ids?.length || 0;
  if (n > 0 && pack.startedAt) {
    for (let t = Math.max(pack.startedAt, since); t <= now; t += SLOT_MS) {
      const slot = Math.floor((t - pack.startedAt) / SLOT_MS);
      const id = pack.ids[slot % n];
      log.set(id, Math.max(log.get(id) || 0, t));
    }
  }
  return [...log.entries()];
}

async function fetchPack(deckIds, recent, learned) {
  const { data, error } = await supabase.rpc('widget_card_pack', {
    p_deck_ids: deckIds,
    p_recent: recent,
    p_learned: learned,
    p_limit: PACK_SIZE,
  });
  if (error) throw error;
  return data || [];
}

function message(key) {
  if (key === 'allLearned') return i18n.t('widget.allLearned', 'Hepsi öğrenildi');
  return i18n.t('widget.pickDecks', 'Widget için deste seç');
}

function pushEmpty(state, images, color) {
  const props = {
    state,
    message: message(state),
    url: 'knowia://widget-settings',
    color: color || 'dark',
    fold: images.fold,
    logo: images.logo,
    glow: images.glow,
    mark: images.mark,
  };
  if (Platform.OS === 'android') {
    KnowiaCardWidget.updateSnapshot({ ...props, cards: [], index: 0 });
  } else {
    KnowiaCardWidget.updateSnapshot(props);
  }
}

function pushCards(cards, startedAt, settings, images) {
  if (Platform.OS === 'android') {
    const index = Math.floor((Date.now() - startedAt) / SLOT_MS) % cards.length;
    KnowiaCardWidget.updateSnapshot({
      state: 'card',
      cards: cards.map(({ q, a, ex, tr, deck, md }) => ({ q, a, ex, tr, deck, md })),
      index,
      mode: settings.mode,
      color: settings.color || 'dark',
      revealed: false,
      fold: images.fold,
      glow: images.glow,
      mark: images.mark,
      nextIcon: images.next,
      flipIcon: images.flip,
    });
    return;
  }
  // From the current slot on, so the order goes on where it is when the
  // background task re-sends an older pack.
  const entries = [];
  const first = Math.max(0, Math.floor((Date.now() - startedAt) / SLOT_MS));
  const slots = Math.ceil((TIMELINE_DAYS * 24 * 60 * 60 * 1000) / SLOT_MS);
  for (let i = first; i < first + slots; i += 1) {
    const card = cards[i % cards.length];
    entries.push({
      date: new Date(startedAt + i * SLOT_MS),
      props: {
        state: 'card',
        q: card.q,
        a: card.a,
        ex: card.ex,
        tr: card.tr,
        deck: card.deck,
        sm: card.sm,
        md: card.md,
        lk: card.lk,
        url: 'knowia://home',
        mode: settings.mode,
        color: settings.color || 'dark',
        fold: images.fold,
        glow: images.glow,
        mark: images.mark,
      },
    });
  }
  KnowiaCardWidget.updateTimeline(entries);
}

// ─── Streak (iOS Lock Screen) ───

function nextMidnight(from, daysAhead) {
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + daysAhead);
  return d;
}

async function pushStreak() {
  if (Platform.OS !== 'ios') return;
  try {
    const { data, error } = await supabase.rpc('get_activity_summary', { p_days: 1 });
    if (error) throw error;
    const streak = data?.current_streak ?? 0;
    const studiedToday = (data?.today_swipes ?? 0) > 0;
    const now = new Date();
    // Studied today: the streak holds until the end of tomorrow. Not yet:
    // it holds until the end of today.
    const breaksAt = nextMidnight(now, studiedToday ? 2 : 1);
    KnowiaStreakWidget.updateTimeline([
      { date: now, props: { streak } },
      { date: breaksAt, props: { streak: 0 } },
    ]);
  } catch (e) {
    console.warn('Widget serisi güncellenemedi:', e?.message || e);
  }
}

// ─── Refresh ───
//
// Leaving the app gives iOS only a few seconds, which a slow network can
// miss. So while the app is open a pack is kept ready (refreshed every few
// minutes); on leaving it is written to the widget at once, then a fresh one
// is fetched and replaces it if there is time.

const PREPARE_EVERY_MS = 10 * 60 * 1000;
let prepared = null; // { userId, at, result }
let running = null;
let rerun = false;

async function currentUserId() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.id || null;
  } catch {
    return null;
  }
}

/** Fetches what the widget should show: { userId, state, cards, settings }. */
async function computePack() {
  const userId = await currentUserId();
  if (!userId) return { userId: null, state: 'empty' };

  const [decks, settings, previous] = await Promise.all([
    getWidgetDecks(userId),
    getWidgetSettings(userId),
    readPack(),
  ]);
  if (decks.length === 0) return { userId, state: 'empty', settings };

  const deckIds = decks.map((d) => d.id);
  const recent = shownLog(previous, userId, Date.now()).map(([id]) => id);
  let rows = await fetchPack(deckIds, recent, false);
  if (rows.length === 0 && settings.useLearned) rows = await fetchPack(deckIds, recent, true);
  if (rows.length === 0) {
    const learned = await fetchPack(deckIds, [], true).catch(() => []);
    return { userId, state: learned.length > 0 ? 'allLearned' : 'empty', settings };
  }
  return { userId, state: 'card', cards: rows.map(toWidgetCard), settings };
}

/** Hands a computed pack to the widget, starting now. */
async function applyPack(result) {
  const images = await ensureImages();
  const now = Date.now();
  if (!result.userId) {
    await AsyncStorage.removeItem(PACK_KEY);
    pushEmpty('empty', images);
    return;
  }
  const previous = await readPack();
  const log = shownLog(previous, result.userId, now);
  if (result.state !== 'card') {
    await AsyncStorage.setItem(PACK_KEY, JSON.stringify({ userId: result.userId, state: result.state, builtAt: now, ids: [], log }));
    pushEmpty(result.state, images, result.settings?.color);
    return;
  }
  const { cards, settings } = result;
  await AsyncStorage.setItem(
    PACK_KEY,
    JSON.stringify({
      userId: result.userId,
      state: 'card',
      builtAt: now,
      startedAt: now,
      ids: cards.map((c) => c.id),
      log,
      // The background task re-sends the pack (Android: a new index, iOS:
      // a timeline that goes on from now).
      cards: cards.map(({ q, a, ex, tr, deck, sm, md, lk }) => ({ q, a, ex, tr, deck, sm, md, lk })),
      mode: settings.mode,
      color: settings.color || 'dark',
    })
  );
  pushCards(cards, now, settings, images);
}

async function rebuild() {
  const result = await computePack();
  prepared = { userId: result.userId, at: Date.now(), result };
  await applyPack(result);
  notify(); // previews in the app show the new card
  if (result.userId) pushStreak();
}

/**
 * Rebuilds the pack and hands it to the widgets. Safe to call often: calls
 * made while one is running are folded into one more run.
 * @param {{ force?: boolean }} options force: rebuild even if the pack is fresh (launch only checks age).
 */
export async function refreshWidgets({ force = true } = {}) {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
  if (!force) {
    const pack = await readPack();
    if (pack?.builtAt && Date.now() - pack.builtAt < REBUILD_ON_LAUNCH_MS) return;
  }
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        rerun = false;
        await rebuild();
      } while (rerun);
    } catch (e) {
      console.warn('Widget güncellenemedi:', e?.message || e);
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Keeps a pack ready for the moment the user leaves the app. */
async function preparePack() {
  if (running) return;
  if (prepared && Date.now() - prepared.at < PREPARE_EVERY_MS - 60 * 1000) return;
  try {
    const result = await computePack();
    prepared = { userId: result.userId, at: Date.now(), result };
  } catch (e) {
    if (__DEV__) console.warn('Widget paketi hazırlanamadı:', e?.message || e);
  }
}

/** The user left the app: the ready pack now, a fresh one if there is time. */
async function onLeaveApp() {
  const ready = prepared;
  if (ready) {
    try {
      const userId = await currentUserId();
      if (ready.userId === userId) await applyPack(ready.result);
    } catch (e) {
      console.warn('Widget güncellenemedi:', e?.message || e);
    }
  }
  refreshWidgets({ force: true });
}

/** Signed out: the widget asks the user to pick decks again. */
export async function clearWidgets() {
  prepared = null;
  await AsyncStorage.removeItem(PACK_KEY).catch(() => {});
  refreshWidgets({ force: true });
}

// ─── Background: next card on Android, a longer timeline on iOS ───

/** Re-sends the stored pack with a new style or colour; the cards and their order stay. */
async function resendPack({ mode, color }) {
  const pack = await readPack();
  const images = await ensureImages();
  if (pack && pack.state && pack.state !== 'card') {
    pushEmpty(pack.state, images, color);
    return;
  }
  if (!pack?.cards?.length || !pack.startedAt) return;
  pushCards(pack.cards, pack.startedAt, { mode, color }, images);
  await AsyncStorage.setItem(PACK_KEY, JSON.stringify({ ...pack, mode, color, pushedAt: Date.now() }));
}

async function rotateFromStoredPack() {
  const pack = await readPack();
  if (!pack?.cards?.length || !pack.startedAt) return;
  // iOS: the timeline already runs for a week; extend it only after a few
  // days, so the widget's daily reload budget isn't spent.
  if (Platform.OS === 'ios' && Date.now() - (pack.pushedAt || pack.startedAt) < 3 * 24 * 60 * 60 * 1000) return;
  const images = await ensureImages();
  const settings = { mode: pack.mode || 'open', color: pack.color || 'dark' };
  pushCards(pack.cards, pack.startedAt, settings, images);
  await AsyncStorage.setItem(PACK_KEY, JSON.stringify({ ...pack, pushedAt: Date.now() }));
}

TaskManager.defineTask(BACKGROUND_TASK, async () => {
  try {
    await rotateFromStoredPack();
    if (Platform.OS === 'ios') await pushStreak();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

let started = false;

/** Call once at app start: rebuild on leaving the app, rotate in the background. */
export function startWidgetUpdates() {
  if (started || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return;
  started = true;

  let prepareTimer = null;
  const startPreparing = () => {
    clearInterval(prepareTimer);
    prepareTimer = setInterval(preparePack, PREPARE_EVERY_MS);
  };
  AppState.addEventListener('change', (state) => {
    if (state === 'background') {
      clearInterval(prepareTimer);
      prepareTimer = null;
      onLeaveApp();
    } else if (state === 'active') {
      preparePack();
      startPreparing();
    }
  });
  refreshWidgets({ force: false }).then(preparePack);
  startPreparing();

  BackgroundTask.registerTaskAsync(BACKGROUND_TASK, { minimumInterval: 30 }).catch((e) =>
    console.warn('Widget arka plan görevi kaydedilemedi:', e?.message || e)
  );
}
