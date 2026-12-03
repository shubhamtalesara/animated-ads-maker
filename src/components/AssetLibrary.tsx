"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, fmtDuration, uploadFile } from "@/lib/client";
import { Button, Card, ErrorNote, Label, inputCls } from "./ui";

export type Asset = {
  id: string;
  kind: "character" | "product" | "reference" | "music";
  label: string;
  keywords: string;
  always: boolean;
  url: string;
  duration: number | null;
};

export function useAssets() {
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [blob, setBlob] = useState(false);
  const reload = useCallback(
    () =>
      api<{ assets: Asset[]; blob: boolean }>("/api/assets").then(
        (r) => {
          setAssets(r.assets);
          setBlob(r.blob);
        },
        () => setAssets([]),
      ),
    [],
  );
  useEffect(() => {
    reload();
  }, [reload]);
  return { assets, blob, reload };
}

const KIND_HELP: Record<Asset["kind"], string> = {
  character: "A character sheet or photo. Used whenever its name/keywords appear in a shot.",
  product: "Packaging shots. Tick “every shot” to keep the product exact in all frames.",
  reference: "A look/style reference (colour, lighting, art style).",
  music: "Royalty-free / public-domain track (MP3, WAV, M4A).",
};

/** Upload form for one kind of asset. */
export function AssetUploader({ kind, blob, onDone }: { kind: Asset["kind"]; blob: boolean; onDone: () => void }) {
  const [label, setLabel] = useState("");
  const [keywords, setKeywords] = useState("");
  const [always, setAlways] = useState(kind === "product");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-500">{KIND_HELP[kind]}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>{kind === "music" ? "Track name" : "Name"}</Label>
          <input
            className={inputCls}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={kind === "character" ? "e.g. veteran" : kind === "product" ? "e.g. GLP-1 kit box" : kind === "music" ? "e.g. Ride of the Valkyries" : "e.g. Pixar look"}
          />
        </div>
        {kind !== "music" && (
          <div>
            <Label hint="Comma-separated words that trigger this reference">Keywords</Label>
            <input className={inputCls} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="veteran, he, man" />
          </div>
        )}
      </div>
      {kind !== "music" && (
        <label className="flex items-center gap-2 text-sm text-zinc-300">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
          Use in every shot
        </label>
      )}
      <input
        ref={fileRef}
        type="file"
        multiple={kind !== "music"}
        accept={kind === "music" ? "audio/*" : "image/png,image/jpeg,image/webp"}
        className="block w-full text-sm text-zinc-400 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-zinc-200"
      />
      <ErrorNote>{err}</ErrorNote>
      <Button
        loading={busy}
        onClick={async () => {
          const files = Array.from(fileRef.current?.files ?? []);
          if (!files.length) return setErr("Choose a file first");
          setBusy(true);
          setErr("");
          try {
            for (const f of files) {
              const up = await uploadFile(f, blob);
              await api("/api/assets", {
                method: "POST",
                json: {
                  url: up.url,
                  content_type: up.contentType,
                  kind,
                  label: label || f.name.replace(/\.[^.]+$/, ""),
                  keywords,
                  always,
                },
              });
            }
            setLabel("");
            setKeywords("");
            if (fileRef.current) fileRef.current.value = "";
            onDone();
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        Upload
      </Button>
    </div>
  );
}

export function AssetTile({
  a,
  selected,
  onToggle,
  onChanged,
  editable,
}: {
  a: Asset;
  selected?: boolean;
  onToggle?: () => void;
  onChanged?: () => void;
  editable?: boolean;
}) {
  const [keywords, setKeywords] = useState(a.keywords);
  const [label, setLabel] = useState(a.label);
  const save = async (patch: Partial<Asset>) => {
    await api(`/api/assets/${a.id}`, { method: "PATCH", json: patch });
    onChanged?.();
  };
  if (a.kind === "music") {
    return (
      <Card className={`flex items-center gap-3 p-3 ${selected ? "ring-2 ring-violet-500" : ""}`}>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{a.label || "Untitled track"}</div>
          <div className="text-xs text-zinc-500">{fmtDuration(a.duration)}</div>
          <audio src={a.url} controls preload="none" className="mt-2 h-8 w-full" />
        </div>
        {editable && (
          <Button variant="ghost" onClick={async () => { if (confirm("Delete this track?")) { await api(`/api/assets/${a.id}`, { method: "DELETE" }); onChanged?.(); } }}>✕</Button>
        )}
      </Card>
    );
  }
  return (
    <Card className={`overflow-hidden ${selected ? "ring-2 ring-violet-500" : ""}`}>
      <button type="button" onClick={onToggle} className="block w-full" disabled={!onToggle}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={a.url} alt={a.label} className="aspect-square w-full object-cover" />
      </button>
      <div className="space-y-1.5 p-2 text-xs">
        {editable ? (
          <>
            <input className={inputCls + " !py-1 !text-xs"} value={label} onChange={(e) => setLabel(e.target.value)} onBlur={() => label !== a.label && save({ label })} placeholder="name" />
            <input className={inputCls + " !py-1 !text-xs"} value={keywords} onChange={(e) => setKeywords(e.target.value)} onBlur={() => keywords !== a.keywords && save({ keywords })} placeholder="keywords" />
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1 text-zinc-400">
                <input type="checkbox" checked={a.always} onChange={(e) => save({ always: e.target.checked })} /> every shot
              </label>
              <button className="text-zinc-500 hover:text-red-400" onClick={async () => { if (confirm("Delete this reference?")) { await api(`/api/assets/${a.id}`, { method: "DELETE" }); onChanged?.(); } }}>delete</button>
            </div>
          </>
        ) : (
          <>
            <div className="truncate font-medium text-zinc-200">{a.label || "—"}</div>
            <div className="truncate text-zinc-500">{a.always ? "every shot" : a.keywords || "no keywords"}</div>
          </>
        )}
        <div className="text-[10px] uppercase tracking-wide text-zinc-600">{a.kind}</div>
      </div>
    </Card>
  );
}
