"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Card, StatusBadge } from "@/components/ui";
import { api, downloadUrl, fmtDuration, timeAgo } from "@/lib/client";

type Row = {
  id: string;
  title: string;
  status: string;
  stage_detail: string | null;
  error: string | null;
  final_url: string | null;
  final_duration: number | null;
  thumb_url: string | null;
  created_at: string;
  scene_count: number;
  shot_count: number;
};

export default function Dashboard() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState<"all" | "done" | "progress" | "review">("all");

  const load = useCallback(
    () =>
      api<{ projects: Row[] }>("/api/projects").then(
        (r) => {
          setRows(r.projects);
          setErr("");
        },
        (e) => setErr((e as Error).message),
      ),
    [],
  );

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const shown = (rows ?? []).filter((r) =>
    filter === "all"
      ? true
      : filter === "done"
        ? r.status === "done"
        : filter === "review"
          ? r.status === "review" || r.status === "failed"
          : ["generating", "animating", "rendering", "draft"].includes(r.status),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Your ads</h1>
          <p className="text-sm text-zinc-400">Every ad you&apos;ve made, with its status, preview and MP4 download.</p>
        </div>
        <div className="flex gap-1 rounded-lg border border-zinc-800 p-1 text-sm">
          {(["all", "done", "review", "progress"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`rounded-md px-3 py-1 ${filter === f ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"}`}
            >
              {{ all: "All", done: "Ready", review: "Needs review", progress: "In progress" }[f]}
            </button>
          ))}
        </div>
      </div>

      {err && <div className="text-sm text-red-400">{err}</div>}
      {rows === null && !err && <div className="text-sm text-zinc-500">Loading…</div>}
      {rows?.length === 0 && (
        <Card className="p-10 text-center">
          <p className="text-zinc-300">No ads yet.</p>
          <Link href="/new" className="mt-3 inline-block text-violet-400 hover:underline">Paste your first script →</Link>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {shown.map((r) => (
          <Card key={r.id} className="overflow-hidden">
            <Link href={`/projects/${r.id}`} className="block">
              <div className="relative aspect-[9/16] bg-zinc-950">
                {r.final_url ? (
                  <video
                    src={r.final_url}
                    poster={r.thumb_url ?? undefined}
                    className="h-full w-full object-cover"
                    muted
                    playsInline
                    preload="none"
                    onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                    onMouseLeave={(e) => {
                      e.currentTarget.pause();
                      e.currentTarget.currentTime = 0;
                    }}
                  />
                ) : r.thumb_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.thumb_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full place-items-center p-4 text-center text-xs text-zinc-500">
                    {r.stage_detail ?? "No preview yet"}
                  </div>
                )}
                <div className="absolute left-2 top-2">
                  <StatusBadge status={r.status} />
                </div>
                {r.final_duration != null && (
                  <div className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-xs">{fmtDuration(r.final_duration)}</div>
                )}
              </div>
            </Link>
            <div className="space-y-1 p-3">
              <Link href={`/projects/${r.id}`} className="line-clamp-1 font-medium hover:underline">{r.title}</Link>
              <div className="text-xs text-zinc-500">
                {r.scene_count} scenes · {r.shot_count} shots · {timeAgo(r.created_at)}
              </div>
              {r.final_url && (
                <a href={downloadUrl(r.final_url)} className="inline-block pt-1 text-xs font-medium text-violet-400 hover:underline">
                  Download MP4
                </a>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
