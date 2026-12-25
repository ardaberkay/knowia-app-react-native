import Anthropic from "@anthropic-ai/sdk";
import { type Usage, usageOf } from "./cards.ts";

// One question to a language model with a fixed output shape, whichever company
// it comes from. The name in wia_settings decides:
//   gpt-…       OpenAI      secret OPENAI_API_KEY
//   claude-…    Anthropic   secret ANTHROPIC_API_KEY
//   gemini-…    Google      secret GEMINI_API_KEY
//   company/…   OpenRouter  secret OPENROUTER_API_KEY   (testing)
// Secrets: Supabase → Edge Functions → Secrets.

// deno-lint-ignore no-explicit-any
type Any = any;
export type Question = {
  model: string;
  strong?: boolean;
  system: string[];
  input: unknown;
  schema: Any;
  effort: "low" | "medium";
  maxTokens: number;
  signal: AbortSignal;
  onText?: (text: string) => void; // the JSON text so far
  onUsage: (model: string, used: Usage) => void; // also after a failure
};

// The model declined for safety reasons.
export class Refused extends Error {}

export const askModel = (q: Question) => q.model.startsWith("claude-") ? askClaude(q) : askChat(q);

let anthropic: Anthropic | null = null;

async function askClaude(q: Question) {
  anthropic ??= new Anthropic({
    apiKey: Deno.env.get("ANTHROPIC_API_KEY"),
    baseURL: Deno.env.get("ANTHROPIC_BASE_URL") || undefined,
    maxRetries: 1,
  });
  const params: Any = {
    model: q.model,
    max_tokens: q.maxTokens,
    // the fixed part comes first, so repeated requests read it from the cache
    system: q.system.map((text) => ({ type: "text", text, cache_control: { type: "ephemeral" } })),
    messages: [{ role: "user", content: JSON.stringify(q.input) }],
    output_config: { effort: q.effort, format: { type: "json_schema", schema: q.schema } },
  };
  // A declined study topic is answered by a fallback model instead.
  if (q.strong) {
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }
  const stream: Any = q.strong
    ? anthropic.beta.messages.stream(params, { signal: q.signal })
    : anthropic.messages.stream(params, { signal: q.signal });
  let text = "";
  let usage: Any = null;
  let served = q.model;
  try {
    for await (const event of stream) {
      if (event.type === "message_start") {
        usage = { ...event.message.usage };
        served = event.message.model || q.model;
      } else if (event.type === "content_block_start" && event.content_block.type === "text") {
        text = ""; // the JSON is in the last text block
      } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        text += event.delta.text;
        q.onText?.(text);
      } else if (event.type === "message_delta") {
        usage = { ...usage, ...Object.fromEntries(Object.entries(event.usage ?? {}).filter(([, v]) => v != null)) };
        if (event.delta.stop_reason === "refusal") throw new Refused();
        if (event.delta.stop_reason !== "end_turn") throw new Error(`stopped: ${event.delta.stop_reason}`);
      }
    }
    return JSON.parse(text);
  } finally {
    q.onUsage(served, usageOf(served, usage));
  }
}

// OpenAI, Google and OpenRouter answer the same "chat completions" request.
const HOSTS = {
  OPENAI: "https://api.openai.com/v1",
  GEMINI: "https://generativelanguage.googleapis.com/v1beta/openai",
  OPENROUTER: "https://openrouter.ai/api/v1",
};
const hostOf = (model: string): keyof typeof HOSTS => {
  if (model.includes("/")) return "OPENROUTER";
  if (model.startsWith("gpt-")) return "OPENAI";
  if (model.startsWith("gemini-")) return "GEMINI";
  throw new Error(`unknown model: ${model}`);
};

async function askChat(q: Question) {
  const host = hostOf(q.model);
  const base = Deno.env.get(`${host}_BASE_URL`) || HOSTS[host];
  const request = () =>
    fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: q.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${Deno.env.get(`${host}_API_KEY`) ?? ""}`,
      },
      body: JSON.stringify({
        model: q.model,
        // both count the thinking too; OpenAI no longer takes the old name
        [host === "OPENAI" ? "max_completion_tokens" : "max_tokens"]: q.maxTokens,
        messages: [
          { role: "system", content: q.system.join("\n\n") },
          { role: "user", content: JSON.stringify(q.input) },
        ],
        reasoning_effort: q.effort,
        response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: q.schema } },
        stream: true,
        stream_options: { include_usage: true },
        ...(host === "OPENAI" ? { store: false } : {}),
        // only providers that keep to the output shape and don't keep the text
        ...(host === "OPENROUTER" ? { provider: { require_parameters: true, data_collection: "deny" } } : {}),
      }),
    });
  let res = await request();
  // Busy: tried once more. OpenRouter also says 402 while it is still booking
  // the request before, and then tells how long to wait.
  const wait = Number(res.headers.get("retry-after"));
  if (res.status === 429 || res.status >= 500 || (res.status === 402 && wait > 0)) {
    await res.body?.cancel();
    await new Promise((done) => setTimeout(done, Math.min(wait || 1, 10) * 1000));
    res = await request();
  }
  if (!res.ok || !res.body) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);

  let text = "";
  let usage: Any = null;
  let stopped = "";
  let rest = "";
  const read = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    const chunk = JSON.parse(data);
    if (chunk.error) throw new Error(`stream: ${String(chunk.error.message ?? "").slice(0, 300)}`);
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (choice?.delta?.refusal) stopped = "content_filter";
    if (choice?.delta?.content) {
      text += choice.delta.content;
      q.onText?.(text);
    }
    if (choice?.finish_reason) stopped ||= choice.finish_reason;
  };
  try {
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + part).split("\n");
      rest = lines.pop() ?? "";
      lines.forEach(read);
    }
    read(rest);
    if (stopped === "content_filter") throw new Refused();
    if (stopped !== "stop") throw new Error(`stopped: ${stopped || "early"}`);
    return JSON.parse(text);
  } finally {
    const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
    const used = usageOf(q.model, {
      input_tokens: (usage?.prompt_tokens ?? 0) - cached,
      cache_read_input_tokens: cached,
      // the total also counts the thinking, which some answers leave out of completion_tokens
      output_tokens: Math.max(usage?.completion_tokens ?? 0, (usage?.total_tokens ?? 0) - (usage?.prompt_tokens ?? 0)),
    });
    // OpenRouter reports what the answer really cost
    q.onUsage(q.model, typeof usage?.cost === "number" ? { ...used, cost: usage.cost } : used);
  }
}
