import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import i18n from '../lib/i18n';
import { triggerHaptic } from '../lib/hapticManager';
import { getCategories } from './CategoryService';
import { getLanguages } from './LanguageService';
import { askWia, getDeckQuestions, refreshWiaStatus, saveWiaCards, setCardsLeft } from './WiaService';

// The chat with Wia, kept outside the screens: cards keep being prepared while
// the user looks at another tab, and the preview page edits the same proposal
// the chat shows. Stored on the phone only.
//
// items, oldest first:
//   { id, from: 'person', text, problem? }   problem: 'offline' | 'stopped'
//   { id, from: 'wia', kind, text, choices, ... } with kind:
//     'text'      a reply
//     'cards'     + proposal { deckId, isNew, deck, cards, plan, chapterIndex, added,
//                 newDeck (the planned deck, while another one is chosen),
//                 repeats (cards left out because the chosen deck has them),
//                 newFrom (index of the first card that joined later) }
//     'official'  + official { id, name, ... }
//     'limit'     + wanted, left, chapterOf (the message whose next chapter was asked for)
//     'crisis'    fixed text with a help link
//     'failed'    + writing, code
// pending: null, or { writing, done, total } while Wia works.

const MAX_ITEMS = 40;
const MAX_SENT_MESSAGES = 16;
const MAX_DRAFT_CARDS = 150; // cards still join a proposal of this size; one save takes 200
const storageKey = (userId) => `wia_chat_${userId}`;

const EMPTY = { userId: null, items: [], pending: null };
let state = EMPTY;
let controller = null; // stops the running request
const listeners = new Set();
let saveTimer = null;

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const persist = () => {
  clearTimeout(saveTimer);
  const { userId, items } = state;
  if (!userId) return;
  saveTimer = setTimeout(() => {
    AsyncStorage.setItem(storageKey(userId), JSON.stringify(items)).catch(() => {});
  }, 400);
};

const update = (patch) => {
  const itemsChanged = Boolean(patch.items);
  state = { ...state, ...patch };
  if (itemsChanged) persist();
  listeners.forEach((listener) => listener());
};

const addItem = (item) => {
  const added = { id: newId(), ...item };
  update({ items: [...state.items, added].slice(-MAX_ITEMS) });
  return added;
};
const patchItem = (id, patch) => update({
  items: state.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
});
const removeItem = (id) => update({ items: state.items.filter((item) => item.id !== id) });

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const getState = () => state;

// Cards not added yet (they used up allowance), or a large deck whose next
// chapter isn't prepared.
const isUnfinished = ({ kind, proposal }) => kind === 'cards' && (proposal.added
  ? !proposal.continued && proposal.chapterIndex + 1 < (proposal.plan.chapters?.length || 0)
  : proposal.cards.length > 0);

const open = async (userId) => {
  if (state.userId === userId) return;
  controller?.abort();
  clearTimeout(saveTimer);
  state = { ...EMPTY, userId };
  listeners.forEach((listener) => listener());
  if (!userId) return;
  try {
    const saved = JSON.parse(await AsyncStorage.getItem(storageKey(userId)) || '[]');
    if (state.userId !== userId || !Array.isArray(saved)) return;
    // the app was closed while saving, or while the next chapter was prepared
    const items = saved.map((item, index) => ({
      ...item,
      saving: false,
      ...(item.proposal && index === saved.length - 1 ? { proposal: { ...item.proposal, continued: false } } : {}),
    }));
    // After a restart the chat goes on only while something in it is unfinished.
    if (!items.some(isUnfinished)) return;
    // a message sent before the saved chat was read stays at the end
    state = { ...state, items: [...items, ...state.items].slice(-MAX_ITEMS) };
    listeners.forEach((listener) => listener());
  } catch { /* unreadable: start empty */ }
};

/** { items, pending } of the signed-in user. */
export function useWiaChat(userId) {
  const chat = useSyncExternalStore(subscribe, getState);
  useEffect(() => { open(userId); }, [userId]);
  return chat.userId === userId ? chat : EMPTY;
}

export const useWiaItem = (itemId) => useSyncExternalStore(subscribe, getState).items.find((item) => item.id === itemId) || null;

// ─── Sending ───

const proposalTitle = ({ deck }) => [deck.name, deck.to_name].filter(Boolean).join(' → ');

// What the model reads as Wia's side of the talk.
const wiaText = (item) => {
  if (item.kind === 'cards') {
    const { cards, added } = item.proposal;
    return `${item.text}\n(${cards.length} cards prepared: ${proposalTitle(item.proposal)}; ${added ? 'added' : 'not added yet'})`;
  }
  if (item.kind === 'official') return `${item.text}\n(ready-made deck suggested: ${item.official.name})`;
  if (item.kind === 'limit') return `(the person has ${item.left} cards left, fewer than the ${item.wanted} asked for)`;
  return item.kind === 'text' ? item.text : '';
};

const conversation = (items) => items
  .filter((item) => !item.problem)
  .map((item) => ({
    from: item.from,
    text: item.from === 'person' ? item.text : wiaText(item),
    ...(item.kind === 'cards' ? { deck: item.proposal.added ? item.proposal.deckId : item.id } : {}),
  }))
  .filter((message) => message.text)
  .slice(-MAX_SENT_MESSAGES);

// Cards not added yet: more cards can join them.
const drafts = (items) => items
  .filter(({ kind, proposal }) => kind === 'cards' && !proposal.added && proposal.cards.length > 0 && proposal.cards.length <= MAX_DRAFT_CARDS)
  .map(({ id, proposal: { deckId, deck, plan, cards } }) => ({
    id, deck: deckId, name: deck.name, to_name: deck.to_name,
    front_lang: plan.front_lang, back_lang: plan.back_lang, count: cards.length,
  }));

const preparedQuestions = (items) => items
  .filter((item) => item.kind === 'cards')
  .flatMap((item) => item.proposal.cards.map((card) => card.question));

const plannedDeck = ({ name, to_name, description, category, front_lang, back_lang }) => (
  { name, to_name, description, category, front_lang, back_lang }
);

const toProposal = (result) => {
  const { plan, target } = result;
  return {
    plan,
    chapterIndex: result.chapter_index || 0,
    isNew: !target,
    deckId: target?.id || null,
    deck: target || plannedDeck(plan),
    cards: result.cards.map((card) => ({ id: newId(), ...card })),
    requestId: result.request_id,
    added: false,
  };
};

const toItem = (result) => {
  const base = { from: 'wia', text: result.reply || '', choices: result.choices || [] };
  switch (result.action) {
    case 'cards': return { ...base, kind: 'cards', proposal: toProposal(result) };
    case 'official': return { ...base, kind: 'official', official: result.official };
    case 'limit': return { ...base, kind: 'limit', wanted: result.wanted, left: result.cards_left };
    case 'crisis': return { ...base, kind: 'crisis' };
    case 'talk_over': return { ...base, kind: 'failed', code: 'talk_over' };
    case 'refused': return { ...base, kind: 'failed', code: 'refused' };
    default: return { ...base, kind: 'text' };
  }
};

const saves = new Map(); // item id → its running save

// The chat with Wia's answer at its end. "10 more" (draftId): the new cards join
// the ones that aren't added yet, as one proposal under the new answer. It keeps
// its id, so a preview page open on it goes on with all of them. If those were
// added in the meantime, the new cards follow them into their deck.
const withAnswer = (items, answer, draftId) => {
  const item = { id: newId(), ...answer };
  const draft = item.kind === 'cards' ? items.find((i) => i.id === draftId)?.proposal : null;
  if (!draft) return [...items, item];
  const { proposal } = item;
  if (draft.added) {
    const { deckId, deck } = draft;
    return [...items, { ...item, proposal: { ...proposal, isNew: false, deckId, deck } }];
  }
  return [
    ...items.map((i) => (i.id === draftId ? { ...i, id: item.id, kind: 'text', proposal: undefined, choices: [] } : i)),
    {
      ...item,
      id: draftId,
      proposal: {
        ...draft,
        cards: [...draft.cards.map((card) => ({ requestId: draft.requestId, ...card })), ...proposal.cards],
        newFrom: draft.cards.length,
        requestId: proposal.requestId,
      },
    },
  ];
};

// Runs one request. Resolves to an error code the screen has to act on
// ('no_cards'), or null.
const run = async (body, personItemId) => {
  const { userId } = state;
  const mine = new AbortController();
  controller = mine;
  update({ pending: { writing: false, done: 0, total: 0 } });
  const isCurrent = () => controller === mine && state.userId === userId;
  try {
    const result = await askWia({
      ...body,
      language: i18n.language,
      add_button: i18n.t('wia.add', 'Ekle'),
      messages: conversation(state.items),
      prepared: preparedQuestions(state.items),
      drafts: drafts(state.items),
    }, {
      signal: mine.signal,
      onEvent: ({ type, count }) => {
        if (!isCurrent()) return;
        const { pending } = state;
        update({
          pending: type === 'writing'
            ? { writing: true, done: 0, total: count }
            : { ...pending, done: count },
        });
      },
    });
    if (!isCurrent()) return null;
    setCardsLeft(userId, result.cards_left);
    // cards for an existing deck show that deck's own colour
    if (result.target) {
      const categories = await getCategories().catch(() => []);
      if (!isCurrent()) return null;
      result.target.category = categories.find((c) => c.id === result.target.category_id)?.sort_order ?? result.plan.category;
    }
    if (result.draft) {
      await saves.get(result.draft)?.catch(() => {});
      if (!isCurrent()) return null;
    }
    const item = toItem(result);
    if (item.kind === 'cards') triggerHaptic('success');
    update({ pending: null, items: withAnswer(state.items, item, result.draft).slice(-MAX_ITEMS) });
    return null;
  } catch (e) {
    if (!isCurrent()) return null;
    const writing = Boolean(state.pending?.writing);
    update({ pending: null });
    const code = e?.code || 'failed';
    if (code === 'no_cards') {
      refreshWiaStatus(userId);
      if (personItemId) removeItem(personItemId);
      return code;
    }
    if (code === 'off') refreshWiaStatus(userId);
    if (personItemId && (code === 'offline' || code === 'stopped')) {
      patchItem(personItemId, { problem: code });
      return null;
    }
    if (code !== 'stopped') addItem({ from: 'wia', kind: 'failed', code, writing, text: '', retry: body });
    return null;
  } finally {
    if (controller === mine) controller = null;
  }
};

/** Sends what the person wrote. Resolves to 'no_cards' when nothing is left. */
export const sendToWia = async (text) => {
  const message = String(text || '').trim();
  if (!message || state.pending) return null;
  const item = addItem({ from: 'person', text: message });
  return run({ kind: 'chat' }, item.id);
};

/**
 * Next chapter of a large deck, once the one before is in the deck.
 * cardsLeft: a shorter chapter, when the allowance doesn't cover all of it.
 */
export const prepareNextChapter = async (itemId, cardsLeft) => {
  const item = state.items.find((i) => i.id === itemId);
  if (!item || state.pending) return null;
  const { plan, chapterIndex, deckId, chapterSize = plan.count } = item.proposal;
  const count = Math.min(chapterSize, cardsLeft || chapterSize);
  patchProposal(itemId, () => ({ continued: true }));
  const code = await run({ kind: 'chat', next: { plan: { ...plan, deck: deckId, count }, index: chapterIndex + 1 } }, null);
  const last = state.items[state.items.length - 1];
  if (last?.id !== itemId && last?.kind === 'cards') {
    // a chapter cut short by the allowance doesn't shorten the ones after it
    patchProposal(last.id, () => ({ chapterSize }));
  } else {
    // not prepared: the button comes back
    patchProposal(itemId, () => ({ continued: false }));
    if (last?.kind === 'limit') patchItem(last.id, { chapterOf: itemId });
  }
  return code;
};

/** "Tekrar dene" on a message that wasn't sent, or on a failed answer. */
export const retryWia = async (itemId) => {
  const item = state.items.find((i) => i.id === itemId);
  if (!item || state.pending) return null;
  if (item.from === 'person') {
    patchItem(itemId, { problem: undefined });
    return run({ kind: 'chat' }, itemId);
  }
  removeItem(itemId);
  return run(item.retry || { kind: 'chat' }, null);
};

export const stopWia = () => controller?.abort();

/** A welcome page example: its cards were prepared in advance. */
export const showWiaExample = (example) => {
  if (state.pending) return;
  addItem({ from: 'person', text: example.title });
  const { deck, cards, reply } = example;
  addItem({
    ...toItem({ action: 'cards', reply, choices: [], plan: { ...deck, chapters: [] }, cards }),
  });
};

/** "Yeni": empties the chat. Cards already added stay in their decks. */
export const clearWiaChat = () => {
  controller?.abort();
  update({ items: [], pending: null });
};

// ─── The proposal (chat and preview page) ───

const patchProposal = (itemId, patch) => {
  const item = state.items.find((i) => i.id === itemId);
  if (item?.proposal) patchItem(itemId, { proposal: { ...item.proposal, ...patch(item.proposal) } });
};

/**
 * Changes from the deck page: { name, to_name, description, category_id,
 * languageIds }. The plan follows, so later chapters are written for them.
 */
export const editWiaDeck = async (itemId, { category_id: categoryId, languageIds, ...texts }) => {
  const [categories, languages] = await Promise.all([getCategories(), getLanguages()]);
  const codeOf = (id) => languages.find((l) => l.id === id)?.language_code || '';
  patchProposal(itemId, ({ deck, plan }) => {
    const details = {
      ...texts,
      category: categories.find((c) => c.id === categoryId)?.sort_order ?? deck.category,
      front_lang: codeOf(languageIds[0]),
      back_lang: codeOf(languageIds[1] ?? languageIds[0]),
    };
    return { deck: { ...deck, ...details, languageIds }, plan: { ...plan, ...details } };
  });
};
export const editWiaCard = (itemId, cardId, fields) => patchProposal(itemId, ({ cards }) => ({
  cards: cards.map((card) => (card.id === cardId ? { ...card, ...fields } : card)),
}));
export const removeWiaCard = (itemId, cardId) => patchProposal(itemId, ({ cards }) => ({
  cards: cards.filter((card) => card.id !== cardId),
}));
/** Puts a removed card back where it was. */
export const restoreWiaCard = (itemId, card, index) => patchProposal(itemId, ({ cards }) => ({
  cards: [...cards.slice(0, index), card, ...cards.slice(index)],
}));

// Same card for "Der Tisch " and "der tisch", as on the server.
const questionKey = (text) => String(text || '').normalize('NFC').trim()
  .replace(/[İIı]/g, 'i').toLowerCase().replace(/\s+/g, ' ').replace(/[?!.…]+$/, '');

/**
 * Where the cards will be saved: one of the person's decks (a row of
 * getWiaDecks), or null for a new deck. Cards the chosen deck already has are
 * left out and come back with another choice. Resolves to their number.
 */
export const setWiaDeck = async (itemId, target) => {
  patchProposal(itemId, ({ isNew, deck, newDeck, plan, cards, repeats = [] }) => {
    const planned = isNew ? deck : newDeck || plannedDeck(plan);
    return {
      isNew: !target,
      deckId: target?.id || null,
      deck: target ? { name: target.name, to_name: target.to_name, category: target.categories?.sort_order } : planned,
      newDeck: planned,
      cards: [...cards, ...repeats],
      repeats: [],
    };
  });
  if (!target) return 0;
  const inDeck = new Set((await getDeckQuestions(target.id).catch(() => [])).map(questionKey));
  const proposal = state.items.find((i) => i.id === itemId)?.proposal;
  if (proposal?.deckId !== target.id || proposal.added || saves.has(itemId)) return 0;
  const isRepeat = (card) => inDeck.has(questionKey(card.question));
  const repeats = proposal.cards.filter(isRepeat);
  if (repeats.length) patchProposal(itemId, ({ cards }) => ({ repeats, cards: cards.filter((card) => !isRepeat(card)) }));
  return repeats.length;
};

const save = async (itemId) => {
  const { userId } = state;
  patchItem(itemId, { saving: true });
  try {
    const { deckId, deck, cards, plan, chapterIndex } = state.items.find((i) => i.id === itemId).proposal;
    const savedDeckId = await saveWiaCards(userId, { deckId, deck, cards, chapterName: plan.chapters?.[chapterIndex] });
    patchItem(itemId, { saving: false });
    patchProposal(itemId, () => ({ added: true, deckId: savedDeckId }));
  } catch (e) {
    patchItem(itemId, { saving: false });
    throw e;
  }
};

/** Saves the proposal's cards. Throws when it couldn't. */
export const addWiaCards = async (itemId) => {
  const item = state.items.find((i) => i.id === itemId);
  if (!item?.proposal || item.proposal.added || item.saving) return;
  const saving = save(itemId);
  saves.set(itemId, saving);
  try { await saving; } finally { saves.delete(itemId); }
};

