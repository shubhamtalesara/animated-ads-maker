import { readFile } from "node:fs/promises";
import { localPathFor } from "./storage";
import { mockStatus, mockSubmit } from "./higgsfield-mock";

const MOCK = process.env.HF_MOCK === "1";

/** Minimal Higgsfield API client (https://docs.higgsfield.ai). */

const BASE = "https://api.higgsfield.ai";

export class HiggsfieldError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfterSeconds?: number,
  ) {
    super(message);
  }
  /** Worth retrying later (rate limit, queue full, server hiccup). */
  get retryable() {
    return this.status === 429 || this.status === 423 || this.status >= 500;
  }
}

function credential(): string {
  const k = process.env.HF_API_KEY || process.env.HF_KEY;
  if (k) return k;
  if (process.env.HF_API_KEY_ID && process.env.HF_API_KEY_SECRET)
    return `${process.env.HF_API_KEY_ID}:${process.env.HF_API_KEY_SECRET}`;
  throw new Error("HF_API_KEY is not set (format: key-id:key-secret).");
}

async function call<T>(method: string, pathOrUrl: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${BASE}/${pathOrUrl.replace(/^\//, "")}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Key ${credential()}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) {
    const detail = (json as { detail?: unknown })?.detail ?? json;
    const msg = typeof detail === "string" ? detail : JSON.stringify(detail);
    const ra = Number(res.headers.get("retry-after"));
    throw new HiggsfieldError(
      `Higgsfield ${method} ${url.replace(BASE, "")} → ${res.status}: ${msg}`.slice(0, 1000),
      res.status,
      Number.isFinite(ra) && ra > 0 ? ra : undefined,
    );
  }
  return json as T;
}

export type HfStatus = "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";
export const TERMINAL: HfStatus[] = ["completed", "failed", "nsfw", "canceled"];

export type HfRequest = {
  status: HfStatus;
  request_id: string;
  status_url?: string;
  error?: string | null;
  images?: { url: string }[];
  video?: { url: string };
};

/**
 * Submit a generation. `idempotencyKey` makes retries safe: the same key returns
 * the original request instead of creating (and charging for) a new one.
 */
export async function submit(endpoint: string, input: Record<string, unknown>, idempotencyKey: string): Promise<HfRequest> {
  if (MOCK) return mockSubmit(endpoint, input, idempotencyKey);
  return call<HfRequest>("POST", endpoint, input, { "Idempotency-Key": idempotencyKey });
}

export async function status(requestId: string): Promise<HfRequest> {
  if (MOCK) return mockStatus(requestId);
  return call<HfRequest>("GET", `requests/${requestId}/status`);
}

export async function estimate(endpoint: string, input: Record<string, unknown>): Promise<{ usd?: string; pricing_description?: string }> {
  return call("POST", `estimate/${endpoint}`, input);
}

/** Upload bytes to Higgsfield's storage and get a public URL usable as model input. */
export async function uploadBytes(bytes: Buffer, contentType: string): Promise<string> {
  const type = contentType === "image/jpg" ? "image/jpeg" : contentType;
  const r = await call<{ public_url: string; upload_url: string; upload_headers?: Record<string, string> }>(
    "POST",
    "files/generate-upload-url",
    { content_type: type },
  );
  const put = await fetch(r.upload_url, {
    method: "PUT",
    headers: r.upload_headers ?? { "Content-Type": type },
    body: new Uint8Array(bytes),
  });
  if (!put.ok) throw new Error(`Higgsfield upload failed: ${put.status} ${await put.text()}`);
  return r.public_url;
}

/**
 * Higgsfield needs public HTTPS URLs for inputs. Vercel Blob URLs already are;
 * local dev files are uploaded to Higgsfield first.
 */
export async function publicInputUrl(url: string, contentType = "image/png"): Promise<string> {
  const local = localPathFor(url);
  if (!local || MOCK) return url;
  const lower = local.toLowerCase();
  const type = lower.endsWith(".jpg") || lower.endsWith(".jpeg")
    ? "image/jpeg"
    : lower.endsWith(".webp")
      ? "image/webp"
      : lower.endsWith(".png")
        ? "image/png"
        : contentType;
  return uploadBytes(await readFile(local), type);
}

export function outputUrl(r: HfRequest): string | null {
  return r.video?.url ?? r.images?.[0]?.url ?? null;
}
