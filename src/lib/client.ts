"use client";

export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

/** Upload a file: straight to Vercel Blob when configured, else to the local dev store. */
export async function uploadFile(file: File, useBlob: boolean): Promise<{ url: string; contentType: string }> {
  if (useBlob) {
    const { upload } = await import("@vercel/blob/client");
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const r = await upload(`uploads/${safe}`, file, {
      access: "public",
      handleUploadUrl: "/api/assets/upload",
      multipart: file.size > 20 * 1024 * 1024,
    });
    return { url: r.url, contentType: file.type };
  }
  const fd = new FormData();
  fd.append("file", file);
  return api("/api/files/upload", { method: "POST", body: fd });
}

export function downloadUrl(url: string): string {
  return url + (url.includes("?") ? "&" : "?") + "download=1";
}

export function fmtDuration(sec: number | null | undefined): string {
  if (sec == null) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m ? `${m}:${String(s).padStart(2, "0")}` : `${s}s`;
}

export function timeAgo(iso: string): string {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}
