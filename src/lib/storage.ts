import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, copyFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { put } from "@vercel/blob";

/**
 * File storage. On Vercel: Vercel Blob (public, unguessable URLs).
 * Locally without a Blob token: files under .data/files served by /api/files/*.
 */

export const LOCAL_ROOT = path.join(process.cwd(), ".data", "files");
const LOCAL_PREFIX = "/api/files/";

export function usingBlob(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

export function localPathFor(url: string): string | null {
  if (!url.startsWith(LOCAL_PREFIX)) return null;
  const rel = decodeURIComponent(url.slice(LOCAL_PREFIX.length));
  const full = path.join(LOCAL_ROOT, rel);
  if (!full.startsWith(LOCAL_ROOT)) return null;
  return full;
}

function safeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9/._-]/g, "_").replace(/\.\.+/g, ".");
}

type Body = Buffer | Uint8Array | string | { filePath: string };

/** Store bytes (or a local file) under `key`; returns the URL to keep in the DB. */
export async function putFile(key: string, body: Body, contentType: string): Promise<string> {
  key = safeKey(key);
  if (usingBlob()) {
    let payload: Buffer | string | Readable;
    let size = 0;
    if (typeof body === "object" && "filePath" in body) {
      size = (await stat(body.filePath)).size;
      payload = createReadStream(body.filePath);
    } else {
      payload = typeof body === "string" ? body : Buffer.isBuffer(body) ? body : Buffer.from(body);
      size = typeof body === "string" ? Buffer.byteLength(body) : body.byteLength;
    }
    const res = await put(key, payload, {
      access: "public",
      contentType,
      addRandomSuffix: true,
      multipart: size > 50 * 1024 * 1024,
    });
    return res.url;
  }
  const dest = path.join(LOCAL_ROOT, key);
  await mkdir(path.dirname(dest), { recursive: true });
  if (typeof body === "object" && "filePath" in body) await copyFile(body.filePath, dest);
  else await writeFile(dest, body);
  return LOCAL_PREFIX + key;
}

/** Copy a remote file (e.g. a Higgsfield output, which expires after 7 days) into our storage. */
export async function copyFromUrl(src: string, key: string, contentType?: string): Promise<string> {
  const local = localPathFor(src);
  if (local) return putFile(key, { filePath: local }, contentType ?? "application/octet-stream");
  const res = await fetch(src);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${src}`);
  const type = contentType || res.headers.get("content-type") || "application/octet-stream";
  const buf = Buffer.from(await res.arrayBuffer());
  return putFile(key, buf, type);
}

/** Download any stored or remote URL to a local file path. */
export async function downloadTo(url: string, dest: string): Promise<string> {
  await mkdir(path.dirname(dest), { recursive: true });
  const local = localPathFor(url);
  if (local) {
    await copyFile(local, dest);
    return dest;
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${url}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dest));
  return dest;
}

/** A URL or file path FFmpeg can read directly (remote URLs are streamed, not downloaded). */
export function ffmpegInput(url: string): string {
  return localPathFor(url) ?? url;
}

export function extFromType(type: string, fallback = "bin"): string {
  const t = type.toLowerCase();
  if (t.includes("png")) return "png";
  if (t.includes("jpeg") || t.includes("jpg")) return "jpg";
  if (t.includes("webp")) return "webp";
  if (t.includes("gif")) return "gif";
  if (t.includes("mpeg") || t.includes("mp3")) return "mp3";
  if (t.includes("wav")) return "wav";
  if (t.includes("mp4")) return "mp4";
  if (t.includes("m4a") || t.includes("aac")) return "m4a";
  if (t.includes("ogg")) return "ogg";
  if (t.includes("flac")) return "flac";
  return fallback;
}
