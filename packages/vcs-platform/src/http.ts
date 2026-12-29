import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { MAX_ATTEMPTS, retryDecision } from "./retry.js";

const USER_AGENT = "open-cr-agent";
// How much of a refused request's answer an error quotes, and how much of
// it is read: enough for the rate-limit message retryDecision looks for.
const MAX_DETAIL_CHARS = 500;
const MAX_REFUSAL_BYTES = 64 * 1024;
// The most of a text answer that is downloaded to find its end: a job's log
// has no size limit, and one longer than this is read as empty.
const MAX_TAIL_SOURCE_BYTES = 32 * 1024 * 1024;

// One platform's API, as a client sets it up once.
export interface PlatformApi {
  // The platform's name, as errors give it.
  platform: string;
  // Authentication, accepted media type, API version.
  headers: Record<string, string>;
  fetch: typeof fetch;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  timeoutMs: (method: string, path: string) => number;
  toError: (status: number, message: string) => Error;
  // Stops a request and the wait before its retry; the abort's reason is thrown.
  signal?: AbortSignal | undefined;
}

export interface PlatformCall {
  method: string;
  url: string;
  // The path as errors give it; a query string is left out.
  path: string;
  body?: unknown;
  // Whether repeating the request after the platform may have acted on it is
  // safe (retryDecision); by default everything but a POST.
  idempotent?: boolean;
  // The answer is text (a job's log), and only its last bytes are wanted:
  // the call resolves to them as a string instead of parsed JSON.
  tailBytes?: number;
}

async function waitForRetry(api: PlatformApi, ms: number): Promise<void> {
  const { signal } = api;
  try {
    await (api.sleep ? api.sleep(ms) : wait(ms, undefined, signal ? { signal } : {}));
  } finally {
    signal?.throwIfAborted();
  }
}

// Sends a JSON request to a platform's API, retrying rate limits, outages
// and lost connections a bounded number of times; resolves to the parsed
// answer, undefined for a 204, or the end of a text answer for `tailBytes`.
export async function sendWithRetry(api: PlatformApi, call: PlatformCall): Promise<unknown> {
  const { method, url, path, body } = call;
  const { signal } = api;
  const idempotent = call.idempotent ?? method !== "POST";
  for (let attempt = 1; ; attempt += 1) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(api.timeoutMs(method, path));
    const init: RequestInit = {
      method,
      headers: {
        ...api.headers,
        "User-Agent": USER_AGENT,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    let response: Response;
    try {
      response = await api.fetch(url, init);
    } catch (error) {
      signal?.throwIfAborted();
      const next = retryDecision(method, idempotent, "network_error", attempt);
      if (!next.retry) throw error;
      await waitForRetry(api, next.waitMs);
      continue;
    }
    if (response.ok) {
      if (call.tailBytes !== undefined) return readTail(response, call.tailBytes);
      return response.status === 204 ? undefined : response.json();
    }
    const answer = await readCapped(response, MAX_REFUSAL_BYTES).catch(() => "");
    const detail = answer.slice(0, MAX_DETAIL_CHARS);
    const next = retryDecision(
      method,
      idempotent,
      { status: response.status, headers: response.headers, body: answer },
      attempt,
    );
    if (!next.retry) {
      const where = `${api.platform} ${method} ${path.split("?")[0]}`;
      throw api.toError(response.status, `${where} failed with ${response.status}: ${detail}`);
    }
    await waitForRetry(api, next.waitMs);
  }
}

// The answer's first `maxBytes` bytes as text; the rest is never downloaded.
async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let left = maxBytes;
  try {
    while (left > 0) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      const chunk = value.subarray(0, left);
      left -= chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// The answer's last `keepBytes` bytes as text, holding no more than about
// that in memory; "" for an answer too long to read to its end.
async function readTail(response: Response, keepBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const kept: Uint8Array[] = [];
  let held = 0;
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
      if (read > MAX_TAIL_SOURCE_BYTES) return "";
      kept.push(value);
      held += value.byteLength;
      while (kept.length > 1 && held - (kept[0]?.byteLength ?? 0) >= keepBytes) {
        held -= kept.shift()?.byteLength ?? 0;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = Buffer.concat(kept);
  return new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.byteLength - keepBytes)));
}

// Only a platform that uses error types to signal rate limits requires a
// string here. Other platforms may include arbitrary extensions.
function graphqlEnvelope(type: z.ZodType) {
  return z.object({
    data: z.unknown().optional(),
    errors: z.array(z.object({ message: z.string(), type: type.optional() })).optional(),
  });
}
const typedEnvelope = graphqlEnvelope(z.string());
const untypedEnvelope = graphqlEnvelope(z.unknown());

// For queries and mutations that are safe to repeat after a lost response.
// A rate limit in a 200 answer has its own budget, separate from HTTP retries.
export async function sendRepeatableGraphql(
  api: PlatformApi,
  call: { url: string; query: string; variables: Record<string, unknown>; rateLimitType?: string },
): Promise<unknown> {
  const { url, query, variables, rateLimitType } = call;
  const schema = rateLimitType === undefined ? untypedEnvelope : typedEnvelope;
  for (let attempt = 1; ; attempt += 1) {
    const { data, errors } = schema.parse(
      await sendWithRetry(api, {
        method: "POST",
        url,
        path: "/graphql",
        body: { query, variables },
        idempotent: true,
      }),
    );
    if (!errors?.length) return data;
    if (
      attempt < MAX_ATTEMPTS &&
      rateLimitType !== undefined &&
      errors.some((error) => error.type === rateLimitType)
    ) {
      await waitForRetry(api, 1_000 * 2 ** attempt);
      continue;
    }
    throw api.toError(
      200,
      `${api.platform} GraphQL failed: ${errors.map((e) => e.message).join("; ")}`,
    );
  }
}

// Both platforms' GraphQL APIs page connections the same way.
export const pageInfoSchema = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});
