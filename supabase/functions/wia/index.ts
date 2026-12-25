import { createClient } from "@supabase/supabase-js";
import { FILL, FILL_SCHEMA, PLAN, PLAN_SCHEMA, WRITE, WRITE_SCHEMA } from "./prompts.ts";
import { addUsage, checkCards, checkPlan, clip, countWritten, LIMITS, NO_USAGE, type Plan } from "./cards.ts";
import { askModel, type Question, Refused } from "./models.ts";

// Wia: turns a chat message into a card proposal, or completes one card.
// Nothing is saved here; the app saves what the user confirms. Limits and
// allowance live in the database (wia_begin / wia_finish, migration
// 20261224090000_wia.sql). Message texts are never stored or logged.
//
// POST { kind: "chat", language, add_button, messages: [{ from, text, deck? }], prepared?, drafts?, next? }
//      prepared: questions of the cards already proposed in this chat
//      drafts: cards proposed in this chat that are not saved yet,
//        [{ id, deck, name, to_name, front_lang, back_lang, count }]; deck: the
//        saved deck the person chose for them
//      messages[].deck: the draft or the saved deck the cards of this message are in
// POST { kind: "fill" | "retry", language, deck_id, card, parent?, previous? }
//
// The answer is a stream of JSON lines:
//   { type: "writing", count }     cards are being written
//   { type: "progress", count }    cards written so far
//   { type: "done", ... }          the result (last line)
//   { type: "error", code }        off | busy | too_fast | paused | daily_limit |
//                                  no_cards | no_retry | bad_request | failed
//
// Which model answers is set in wia_settings (model_fast, model_strong); each
// company's key is a secret, see models.ts.
// OPTIONS shows which version is deployed (header x-wia-version).

const VERSION = "3"; // one higher with every deploy

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// New-style secret key when available, legacy service role otherwise.
function adminKey() {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys?.default) return keys.default as string;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

const admin = createClient(Deno.env.get("SUPABASE_URL")!, adminKey(), { auth: { persistSession: false } });

const MAX_MESSAGES = 12;
const MAX_MESSAGE_CHARS = 1000;
const MAX_DECKS = 60;
const MAX_PREPARED = 120;
const MAX_DRAFTS = 10;
const MAX_EXISTING = 600;

class WiaError extends Error {
  constructor(public code: string) { super(code); }
}
// deno-lint-ignore no-explicit-any
type Any = any;
type Ctx = { signal: AbortSignal; used: typeof NO_USAGE; model: string };

const ask = async (ctx: Ctx, options: Omit<Question, "signal" | "onUsage">) =>
  await askModel({
    ...options, signal: ctx.signal,
    onUsage: (model, used) => { ctx.model = model; ctx.used = addUsage(ctx.used, used); },
  });

// ── Chat ──

type DeckRow = {
  id: string; name: string; to_name: string | null; card_count: number; category_id: string | null; is_shared: boolean | null;
  decks_languages: { side: string | null; languages: { language_code: string } | null }[];
};
const sideLang = (d: DeckRow, side: string) =>
  d.decks_languages.find((l) => l.side === side)?.languages?.language_code ?? "";

async function chat(ctx: Ctx, body: Any, userId: string, grant: Any, send: (line: unknown) => void) {
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .slice(-MAX_MESSAGES)
    .map((m: Any) => ({ from: m?.from === "wia" ? "wia" : "person", text: clip(m?.text, MAX_MESSAGE_CHARS), deck: clip(m?.deck, 60) }))
    .filter((m: Any) => m.text);
  // the next chapter is asked for with a button, after Wia's own message
  const last = messages.findLast((m: Any) => m.from === "person");
  if (!last || (!body.next && last !== messages[messages.length - 1])) throw new WiaError("bad_request");
  const language = clip(body.language, 12) || "en";
  const prepared: string[] = (Array.isArray(body.prepared) ? body.prepared : [])
    .slice(-MAX_PREPARED).map((q: unknown) => clip(q, LIMITS.question)).filter(Boolean);
  const drafts = (Array.isArray(body.drafts) ? body.drafts : []).slice(-MAX_DRAFTS).map((d: Any) => ({
    id: clip(d?.id, 60), deck: clip(d?.deck, 60), name: clip(d?.name, 70), to_name: clip(d?.to_name, 70),
    front: clip(d?.front_lang, 12), back: clip(d?.back_lang, 12), cards: Number(d?.count) | 0,
  }));

  const [mine, official] = await Promise.all([
    admin.from("decks")
      .select("id, name, to_name, card_count, category_id, is_shared, decks_languages(side, languages(language_code))")
      .eq("user_id", userId).eq("is_admin_created", false)
      .order("updated_at", { ascending: false }).limit(MAX_DECKS),
    admin.rpc("wia_official_decks", { p_language: language }),
  ]);
  if (mine.error) throw mine.error;
  if (official.error) throw official.error;
  const decks = (mine.data ?? []) as unknown as DeckRow[];
  const ready = (official.data ?? []) as Any[];

  // The next chapter of a large deck: the app sends the plan back, so the
  // conversation doesn't have to be read again.
  let plan: Plan | null = null;
  let draft: Any = null; // cards not saved yet that the new ones join
  let sharedDeck = ""; // the deck asked for, when it can't take cards
  let chapterIndex = 0;
  if (body.next) {
    plan = checkPlan(body.next.plan);
    chapterIndex = Number(body.next.index) | 0;
    if (!plan || !plan.chapters[chapterIndex]) throw new WiaError("bad_request");
  } else {
    const readyList = ready.map((d, i) =>
      `r${i + 1} | ${d.name} | ${d.to_name ?? ""} | ${d.front_lang ?? "-"} > ${d.back_lang ?? "-"} | ${d.card_count} cards`
    ).join("\n");
    // the model works with short ids: d1, d2 for decks, p1, p2 for drafts
    const shortIds = new Map<string, string>([
      ...decks.map((d, i): [string, string] => [d.id, `d${i + 1}`]),
      ...drafts.map((d: Any, i: number): [string, string] => [d.id, `p${i + 1}`]),
    ]);
    const answer = await ask(ctx, {
      model: grant.model_fast,
      system: [PLAN, `# Knowia's ready-made decks\nid | name | to_name | front > back | size\n${readyList || "(none)"}`],
      input: {
        app_language: language,
        cards_left: grant.cards_left,
        decks: [
          ...decks.map((d) => ({
            id: shortIds.get(d.id), name: d.name, to_name: d.to_name ?? "", front: sideLang(d, "front"), back: sideLang(d, "back"),
            cards: d.card_count, ...(d.is_shared ? { shared: true } : {}),
          })),
          ...drafts.map(({ id, deck: _chosen, ...d }: Any) => ({ id: shortIds.get(id), ...d, saved: false })),
        ],
        conversation: messages.map(({ deck, ...m }: Any) => (shortIds.has(deck) ? { ...m, deck: shortIds.get(deck) } : m)),
      },
      schema: PLAN_SCHEMA,
      effort: "low",
      maxTokens: 6000,
    });
    const choices = cleanChoices(answer.choices);

    if (answer.action === "official") {
      const deck = ready[Number(String(answer.official?.deck ?? "").replace(/\D/g, "")) - 1];
      if (deck) {
        const chapters = (deck.chapters ?? []).length;
        return {
          result: {
            action: "official", reply: clip(answer.reply, 600), choices: [],
            official: {
              id: deck.id, name: deck.name, to_name: deck.to_name, category: deck.category,
              card_count: deck.card_count, chapter_count: chapters,
            },
          },
          cards: 0,
        };
      }
    }
    if (answer.action === "crisis") return { result: { action: "crisis", reply: "", choices: [] }, cards: 0 };
    if (answer.action !== "cards") {
      // today's talking is used up; asking for cards still works
      if (grant.talk_left <= 0) return { result: { action: "talk_over", reply: "", choices: [] }, cards: 0 };
      const reply = clip(answer.reply, 600);
      if (!reply) throw new Error("empty reply");
      return { result: { action: answer.action === "official" ? "talk" : answer.action, reply, choices }, cards: 0 };
    }
    plan = checkPlan(answer.plan);
    if (!plan) throw new Error("bad plan");
    // the model's short ids → real ones, so a made-up id can't reach a deck
    const at = Number(plan.deck.slice(1)) - 1;
    draft = /^p\d+$/.test(plan.deck) ? drafts[at] ?? null : null;
    const own = /^d\d+$/.test(plan.deck) ? decks[at] : decks.find((d) => d.id === draft?.deck);
    if (own?.is_shared && !draft) sharedDeck = own.name;
    plan.deck = own && !own.is_shared ? own.id : "new";
  }

  const target = plan.deck === "new" ? null : decks.find((d) => d.id === plan!.deck) ?? null;
  if (plan.deck !== "new" && !target) throw new WiaError("bad_request");

  // More cards asked for than are left: the app asks how to go on.
  const wanted = Math.min(plan.requested || plan.count, plan.chapters.length ? plan.count : grant.max_cards);
  if ((plan.requested > 0 || body.next) && wanted > grant.cards_left) {
    return { result: { action: "limit", reply: "", choices: [], wanted, cards_left: grant.cards_left }, cards: 0 };
  }
  const count = Math.min(plan.count, grant.max_cards, grant.cards_left);

  let existing: string[] = [];
  if (target) {
    const { data, error } = await admin.from("cards").select("question")
      .eq("deck_id", target.id).order("created_at", { ascending: false }).limit(MAX_EXISTING);
    if (error) throw error;
    existing = (data ?? []).map((c: Any) => String(c.question ?? ""));
  }

  send({ type: "writing", count });
  let written = 0;
  const strong = plan.kind === "knowledge";
  const answer = await ask(ctx, {
    model: strong ? grant.model_strong : grant.model_fast,
    strong,
    system: [WRITE],
    input: {
      app_language: language,
      last_message: last.text,
      add_button: clip(body.add_button, 40),
      plan: {
        brief: plan.brief, name: plan.name, to_name: plan.to_name, kind: plan.kind,
        front_lang: plan.front_lang, back_lang: plan.back_lang, count,
        ...((target || draft) && !plan.chapters.length ? { adds_to: target?.name ?? draft.name } : {}),
        ...(sharedDeck ? { shared_deck: sharedDeck } : {}),
        ...(plan.chapters.length ? { chapter_number: chapterIndex + 1, chapter: plan.chapters[chapterIndex], all_chapters: plan.chapters } : {}),
      },
      existing_questions: existing.map((q) => clip(q, 100)),
      cards_in_chat: prepared.map((q) => clip(q, 100)),
    },
    schema: WRITE_SCHEMA,
    effort: "medium",
    maxTokens: 6000 + count * 500, // about twice what the longest answers took
    onText: (text) => {
      const n = Math.min(countWritten(text), count);
      if (n > written) send({ type: "progress", count: written = n });
    },
  });
  const reply = clip(answer.reply, 600);
  const choices = cleanChoices(answer.choices);
  // the deck covers the topic already: Wia says so and nothing is taken
  if (!answer.cards?.length && reply) return { result: { action: "talk", reply, choices }, cards: 0 };
  const cards = checkCards(answer.cards, { existing: draft ? [...existing, ...prepared] : existing, max: count, kind: plan.kind });
  if (!cards.length) throw new Error("no usable cards");

  return {
    result: {
      action: "cards",
      reply,
      choices,
      plan: { ...plan, count },
      chapter_index: chapterIndex,
      target: target ? { id: target.id, name: target.name, to_name: target.to_name, category_id: target.category_id } : null,
      draft: draft?.id ?? null,
      cards,
    },
    cards: cards.length,
  };
}

const cleanChoices = (raw: unknown) =>
  (Array.isArray(raw) ? raw : []).map((c) => clip(c, 60)).filter(Boolean).slice(0, 3);

// ── "Doldur": one card ──

async function fill(ctx: Ctx, body: Any, userId: string, grant: Any) {
  const card = {
    question: clip(body.card?.question, LIMITS.question),
    answer: clip(body.card?.answer, LIMITS.answer),
    example: clip(body.card?.example, LIMITS.example),
    note: clip(body.card?.note, LIMITS.note),
  };
  if (!card.question) throw new WiaError("bad_request");
  const { data: deck, error } = await admin.from("decks")
    .select("name, to_name, decks_languages(side, languages(language_code))")
    .eq("id", clip(body.deck_id, 60)).eq("user_id", userId).maybeSingle();
  if (error || !deck) throw new WiaError("bad_request");
  const d = deck as unknown as DeckRow;

  const answer = await ask(ctx, {
    model: grant.model_fast,
    system: [FILL],
    input: {
      app_language: clip(body.language, 12) || "en",
      deck: { name: d.name, to_name: d.to_name ?? "", front_lang: sideLang(d, "front"), back_lang: sideLang(d, "back") },
      card,
      ...(body.kind === "retry" && body.previous
        ? { previous: { answer: clip(body.previous.answer, 300), example: clip(body.previous.example, 200) } } : {}),
    },
    schema: FILL_SCHEMA,
    effort: "medium",
    maxTokens: 4000,
  });

  const suggestion = clip(answer.did_you_mean, LIMITS.question);
  if (answer.declined) return { result: { action: "declined" }, cards: 0 };
  if (suggestion && suggestion !== card.question) return { result: { action: "did_you_mean", question: suggestion }, cards: 0 };
  // fields the person filled in are never replaced
  const filled = {
    answer: card.answer || clip(answer.answer, LIMITS.answer),
    example: card.example || clip(answer.example, LIMITS.example),
    note: card.note || clip(answer.note, LIMITS.note),
  };
  const added = filled.answer !== card.answer || filled.example !== card.example || filled.note !== card.note;
  if (answer.unsure || !filled.answer || !added) return { result: { action: "unsure" }, cards: 0 };
  return { result: { action: "filled", card: filled }, cards: body.kind === "retry" ? 0 : 1 };
}

// ── Request ──

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: { ...corsHeaders, "x-wia-version": VERSION } });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "Missing Authorization header" });
  const { data: { user }, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !user) return json(401, { error: "Unauthorized" });

  let body: Any;
  try { body = await req.json(); } catch { return json(400, { error: "Bad request" }); }
  if (!["chat", "fill", "retry"].includes(body?.kind)) return json(400, { error: "Bad request" });

  const abort = new AbortController();
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (line: unknown) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(JSON.stringify(line) + "\n")); } catch { open = false; }
      };
      // an empty line now and then keeps the connection open while the model thinks
      const ping = setInterval(() => {
        try { controller.enqueue(encoder.encode("\n")); } catch { open = false; }
      }, 10_000);

      const ctx: Ctx = { signal: abort.signal, used: NO_USAGE, model: "" };
      let requestId: string | null = null;
      const finish = async (status: "done" | "failed", cards = 0) => {
        if (!requestId) return null;
        const { data, error } = await admin.rpc("wia_finish", {
          p_request: requestId, p_status: status, p_cards: cards, p_model: ctx.model || null,
          p_input: ctx.used.input, p_cached: ctx.used.cached, p_output: ctx.used.output, p_cost: ctx.used.cost,
        });
        if (error) console.error("wia_finish failed:", error.message);
        return data as Any;
      };

      try {
        const { data: grant, error } = await admin.rpc("wia_begin", {
          p_user: user.id, p_kind: body.kind, p_parent: body.kind === "retry" ? body.parent ?? null : null,
        });
        if (error) throw error;
        if (grant.error) throw new WiaError(grant.error);
        requestId = grant.request_id;

        const { result, cards } = body.kind === "chat"
          ? await chat(ctx, body, user.id, grant, send)
          : await fill(ctx, body, user.id, grant);
        if (abort.signal.aborted) throw new Error("cancelled");
        const after = await finish("done", cards);
        send({ type: "done", request_id: requestId, cards_left: after?.cards_left ?? grant.cards_left, ...result });
      } catch (e) {
        const after = await finish(e instanceof Refused ? "done" : "failed");
        if (e instanceof Refused) {
          send({ type: "done", action: body.kind === "chat" ? "refused" : "declined", reply: "", choices: [], cards_left: after?.cards_left });
        } else {
          if (!(e instanceof WiaError) && !abort.signal.aborted) console.error("wia error:", (e as Error)?.message);
          send({ type: "error", code: e instanceof WiaError ? e.code : "failed" });
        }
      } finally {
        clearInterval(ping);
        open = false;
        try { controller.close(); } catch { /* the app hung up */ }
      }
    },
    // "Durdur" or a closed app: stop the model, nothing is taken from the allowance
    cancel() { abort.abort(); },
  });

  return new Response(stream, {
    headers: { ...corsHeaders, "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
});
