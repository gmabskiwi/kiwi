/**
 * Server-side HTTP with caching, rate limiting, retry/backoff and explicit
 * rate-limit reporting.
 *
 * This module exists to satisfy one hard requirement: the app must not fire
 * dozens of duplicate requests on every page load. Identical in-flight
 * requests are de-duplicated, successful responses are cached for a TTL, and
 * every provider is throttled to a configured requests-per-second budget.
 *
 * Server-only. Never import from a client component: provider API keys are
 * read here from process.env and must never reach the browser.
 */

import { z } from "zod";

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly provider: string,
    readonly status?: number,
    readonly rateLimited: boolean = false,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();

/** Rate-limit events surfaced on the Data Quality page. */
const rateLimitLog: { provider: string; at: Date; detail: string }[] = [];

export function getRateLimitEvents(): ReadonlyArray<{
  provider: string;
  at: Date;
  detail: string;
}> {
  return rateLimitLog.slice(-50);
}

function recordRateLimit(provider: string, detail: string): void {
  rateLimitLog.push({ provider, at: new Date(), detail });
  if (rateLimitLog.length > 200) rateLimitLog.splice(0, rateLimitLog.length - 200);
}

function defaultTtlMs(): number {
  const raw = Number(process.env["PROVIDER_CACHE_TTL_SECONDS"] ?? "300");
  return (Number.isFinite(raw) && raw > 0 ? raw : 300) * 1000;
}

function ratePerSecond(): number {
  const raw = Number(process.env["PROVIDER_RATE_LIMIT_RPS"] ?? "4");
  return Number.isFinite(raw) && raw > 0 ? raw : 4;
}

// --- Token-bucket throttle, one bucket per provider -------------------------

const buckets = new Map<string, { tokens: number; lastRefill: number }>();

async function acquireToken(provider: string): Promise<void> {
  const rps = ratePerSecond();
  const capacity = Math.max(1, rps);
  for (;;) {
    const now = Date.now();
    const bucket = buckets.get(provider) ?? { tokens: capacity, lastRefill: now };
    const elapsed = (now - bucket.lastRefill) / 1000;
    bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * rps);
    bucket.lastRefill = now;
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      buckets.set(provider, bucket);
      return;
    }
    buckets.set(provider, bucket);
    const waitMs = Math.ceil(((1 - bucket.tokens) / rps) * 1000);
    await sleep(Math.min(waitMs, 1000));
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface FetchJsonOptions<T> {
  provider: string;
  schema: z.ZodType<T>;
  /** Cache key; defaults to method+url+body. */
  cacheKey?: string;
  ttlMs?: number;
  method?: "GET" | "POST";
  body?: unknown;
  headers?: Record<string, string>;
  /** Total attempts including the first. */
  retries?: number;
  timeoutMs?: number;
  /** Skip the cache for an explicit manual refresh. */
  force?: boolean;
}

/**
 * Fetch + validate JSON with caching, de-duplication, throttling and
 * exponential backoff (with jitter) on 429/5xx/network errors.
 *
 * Every external payload passes through a Zod schema — nothing untrusted is
 * used unvalidated.
 */
export async function fetchJson<T>(url: string, opts: FetchJsonOptions<T>): Promise<T> {
  const {
    provider,
    schema,
    method = "GET",
    body,
    headers = {},
    retries = 4,
    timeoutMs = 20_000,
    force = false,
  } = opts;

  const key = opts.cacheKey ?? `${method}:${url}:${body ? JSON.stringify(body) : ""}`;
  const ttl = opts.ttlMs ?? defaultTtlMs();

  if (!force) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.value as T;

    const pending = inFlight.get(key);
    if (pending) return (await pending) as T;
  }

  const task = (async (): Promise<T> => {
    let lastError: unknown;
    for (let attempt = 0; attempt < retries; attempt += 1) {
      if (attempt > 0) {
        // 500ms, 1s, 2s, 4s ... with jitter to avoid thundering herds.
        const backoff = 500 * 2 ** (attempt - 1);
        await sleep(backoff + Math.random() * 250);
      }
      await acquireToken(provider);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(url, {
          method,
          signal: controller.signal,
          headers: {
            accept: "application/json",
            ...(body ? { "content-type": "application/json" } : {}),
            ...headers,
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          cache: "no-store",
        });

        if (response.status === 429) {
          recordRateLimit(provider, `HTTP 429 from ${hostOf(url)}`);
          lastError = new ProviderError(
            `${provider} rate limited (HTTP 429)`,
            provider,
            429,
            true,
          );
          continue;
        }
        if (response.status >= 500) {
          lastError = new ProviderError(
            `${provider} server error (HTTP ${response.status})`,
            provider,
            response.status,
          );
          continue;
        }
        if (!response.ok) {
          // 4xx other than 429 will not fix themselves — fail fast.
          throw new ProviderError(
            `${provider} returned HTTP ${response.status} for ${hostOf(url)}`,
            provider,
            response.status,
          );
        }

        const json: unknown = await response.json();
        const parsed = schema.safeParse(json);
        if (!parsed.success) {
          throw new ProviderError(
            `${provider} returned an unexpected payload shape: ${parsed.error.issues
              .slice(0, 3)
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join(", ")}`,
            provider,
          );
        }
        cache.set(key, { value: parsed.data, expiresAt: Date.now() + ttl });
        return parsed.data;
      } catch (error) {
        if (error instanceof ProviderError && !error.rateLimited && error.status && error.status < 500) {
          throw error;
        }
        lastError = error;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new ProviderError(`${provider} failed after ${retries} attempts`, provider);
  })();

  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    inFlight.delete(key);
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Try adapters in order and return the first success, collecting the reason
 * each earlier one failed. Callers surface `errors` rather than pretending the
 * missing providers returned zero.
 */
export async function firstSuccess<T>(
  adapters: { name: string; run: () => Promise<T> }[],
): Promise<{ value: T; provider: string; errors: { name: string; message: string }[] } | {
  value: null;
  provider: null;
  errors: { name: string; message: string }[];
}> {
  const errors: { name: string; message: string }[] = [];
  for (const adapter of adapters) {
    try {
      const value = await adapter.run();
      return { value, provider: adapter.name, errors };
    } catch (error) {
      errors.push({
        name: adapter.name,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { value: null, provider: null, errors };
}

/** Test/refresh hook. */
export function clearHttpCache(): void {
  cache.clear();
  inFlight.clear();
}

export function cacheStats(): { entries: number; inFlight: number } {
  return { entries: cache.size, inFlight: inFlight.size };
}
