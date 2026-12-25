// Pure helpers of functions/wia: no network, no database.

export type Card = { question: string; answer: string; example: string; note: string };
export type Usage = { input: number; cached: number; output: number; cost: number };

export const LIMITS = { question: 400, answer: 300, example: 200, note: 200 };

export const clip = (value: unknown, max: number) => {
  const text = typeof value === "string" ? value.replace(/\u0000/g, "").trim() : "";
  return [...text].length > max ? [...text].slice(0, max).join("").trim() : text;
};

// Same card key for "Der Tisch " and "der tisch"; the hint in parentheses stays,
// because it tells two meanings of one word apart.
export const cardKey = (text: string) =>
  text.normalize("NFC").trim().replace(/[İIı]/g, "i").toLowerCase().replace(/\s+/g, " ").replace(/[?!.…]+$/, "");

// Checks the written cards in code: empty or too long ones, repeats (also of
// cards already in the deck) and questions that contain their answer are left
// out. Never returns more than max.
export function checkCards(raw: unknown, { existing = [], max, kind }: { existing?: string[]; max: number; kind: string }): Card[] {
  const seen = new Set(existing.map(cardKey));
  const out: Card[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (out.length >= max) break;
    const c = {
      question: clip(item?.question, 2000),
      answer: clip(item?.answer, 2000),
      example: clip(item?.example, 2000),
      note: clip(item?.note, 2000),
    };
    if (!c.question || !c.answer) continue;
    if (c.question.length > LIMITS.question || c.answer.length > LIMITS.answer) continue;
    // an example or note that doesn't fit is dropped, not cut mid-sentence
    if (c.example.length > LIMITS.example) c.example = "";
    if (c.note.length > LIMITS.note) c.note = "";
    const key = cardKey(c.question);
    if (seen.has(key)) continue;
    if (kind === "knowledge" && givesAnswerAway(c)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

function givesAnswerAway({ question, answer }: Card) {
  const a = cardKey(answer);
  if (a.length < 4) return false;
  const at = cardKey(question).indexOf(a);
  if (at < 0) return false;
  // whole words only: "oran" inside "oranı" still counts, inside "koran" doesn't
  return at === 0 || /[^\p{L}\p{N}]/u.test(cardKey(question)[at - 1]);
}

// US dollars per million tokens: input, cached input, cache write, output.
const PRICES: Record<string, [number, number, number, number]> = {
  "gpt-6-luna": [0.1, 0.01, 0.125, 0.5],
  "gpt-6.1-terra": [1, 0.05, 1.25, 5],
  "claude-haiku-5-5": [0.1, 0.01, 0.125, 0.5],
  "claude-sonnet-5-6": [2, 0.1, 2.5, 10],
  "gemini-3.5-flash-lite": [0.3, 0.03, 0.3, 2.5],
  "gemini-helium": [1.5, 0.075, 1.5, 7.5],
};
const UNKNOWN_PRICE: [number, number, number, number] = [5, 0.5, 6.25, 25];

type RawUsage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};
export function usageOf(model: string, u: RawUsage | null | undefined): Usage {
  const [pIn, pRead, pWrite, pOut] = PRICES[model.replace(/^openai\//, "")] ?? UNKNOWN_PRICE;
  const input = u?.input_tokens ?? 0;
  const read = u?.cache_read_input_tokens ?? 0;
  const write = u?.cache_creation_input_tokens ?? 0;
  const output = u?.output_tokens ?? 0;
  return { input: input + write, cached: read, output, cost: (input * pIn + read * pRead + write * pWrite + output * pOut) / 1e6 };
}
export const addUsage = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output, cost: a.cost + b.cost,
});
export const NO_USAGE: Usage = { input: 0, cached: 0, output: 0, cost: 0 };

export type Plan = {
  deck: string;
  kind: "language" | "knowledge";
  brief: string;
  name: string;
  to_name: string;
  description: string;
  front_lang: string;
  back_lang: string;
  category: number;
  requested: number;
  count: number;
  chapters: string[];
};

// A plan comes from the model, or back from the app for the next chapter of a
// large deck, so every field is checked before it is used.
// deno-lint-ignore no-explicit-any
export function checkPlan(p: any): Plan | null {
  if (!p || typeof p !== "object") return null;
  const number = (v: unknown, min: number, max: number, or: number) =>
    Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : or;
  const plan: Plan = {
    deck: clip(p.deck, 60) || "new",
    kind: p.kind === "language" ? "language" : "knowledge",
    brief: clip(p.brief, 800),
    name: clip(p.name, 70),
    to_name: clip(p.to_name, 70),
    description: clip(p.description, 300),
    front_lang: clip(p.front_lang, 12),
    back_lang: clip(p.back_lang, 12),
    category: number(p.category, 1, 8, 8),
    requested: number(p.requested, 0, 2000, 0),
    count: number(p.count, 1, 50, 20),
    chapters: (Array.isArray(p.chapters) ? p.chapters : []).map((c: unknown) => clip(c, 60)).filter(Boolean).slice(0, 40),
  };
  if (!plan.name || !plan.brief) return null;
  if (plan.chapters.length === 1) plan.chapters = [];
  return plan;
}

// How many cards are already in a JSON text that is still being written.
export const countWritten = (json: string) => Math.max(0, (json.match(/"question"\s*:/g)?.length ?? 0) - 1);
