"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AssetTile, AssetUploader, useAssets, type Asset } from "@/components/AssetLibrary";
import { SettingsForm } from "@/components/SettingsForm";
import { Button, Card, ErrorNote, Label, inputCls } from "@/components/ui";
import { api } from "@/lib/client";
import type { ProjectSettings } from "@/lib/db";
import { DEFAULT_IMAGE_MODEL, DEFAULT_VIDEO_MODEL, IMAGE_MODELS, VIDEO_MODELS } from "@/lib/models";
import { parseScript } from "@/lib/parser";
import { TRANSITIONS, defaultsFromStyle } from "@/lib/transitions";

const STORAGE_KEY = "ad-studio:last-settings";

function initialSettings(): ProjectSettings {
  const base: ProjectSettings = {
    imageModel: DEFAULT_IMAGE_MODEL,
    imageQuality: IMAGE_MODELS[DEFAULT_IMAGE_MODEL].defaultQuality,
    imageResolution: IMAGE_MODELS[DEFAULT_IMAGE_MODEL].defaultResolution,
    variants: 2,
    videoModel: DEFAULT_VIDEO_MODEL,
    videoResolution: VIDEO_MODELS[DEFAULT_VIDEO_MODEL].defaultResolution,
    voiceId: "",
    voiceModel: "eleven_multilingual_v2",
    stability: 0.5,
    similarity: 0.75,
    styleExaggeration: 0.2,
    speed: 1,
    musicTrackId: "random",
    musicVolume: 0.22,
    sceneTransition: "crossfade",
    shotTransition: "cut",
    scenePadding: 0.5,
    outputHeight: 1920,
  };
  return base;
}

export default function NewAdPage() {
  const router = useRouter();
  const { assets, blob, reload } = useAssets();
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [style, setStyle] = useState("");
  const [rawSettings, setSettings] = useState<ProjectSettings>(initialSettings);
  const [touchedTransitions, setTouchedTransitions] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [uploadKind, setUploadKind] = useState<Asset["kind"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Remember the last used settings (voice, models, music…). Read after mount to avoid a hydration mismatch.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore from localStorage
      if (saved) setSettings((s) => ({ ...s, ...JSON.parse(saved) }));
    } catch {}
  }, []);

  // The style box sets default transitions until you pick them by hand.
  const settings = useMemo(() => {
    if (touchedTransitions) return rawSettings;
    const t = defaultsFromStyle(style);
    return { ...rawSettings, sceneTransition: t.scene, shotTransition: t.shot };
  }, [rawSettings, style, touchedTransitions]);
  const parsed = useMemo(() => parseScript(script), [script]);
  const words = parsed.scenes.reduce((n, s) => n + s.vo.split(/\s+/).filter(Boolean).length, 0);
  const shotCount = parsed.scenes.reduce((n, s) => n + s.shots.length, 0);
  const estSeconds = words / 2.5 + parsed.scenes.length * settings.scenePadding;


  const imageAssets = (assets ?? []).filter((a) => a.kind !== "music");
  const music = (assets ?? []).filter((a) => a.kind === "music");

  async function submit() {
    setErr("");
    if (!parsed.scenes.length) return setErr(parsed.warnings[0] ?? "Add a script");
    if (!settings.voiceId) return setErr("Pick an ElevenLabs voice");
    setBusy(true);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      const { id } = await api<{ id: string }>("/api/projects", {
        method: "POST",
        json: { title, script, style, settings, assetIds: selected },
      });
      await api(`/api/projects/${id}/generate`, { method: "POST", json: {} });
      router.push(`/projects/${id}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">New ad</h1>
        <p className="text-sm text-zinc-400">
          Paste the script. Stills and voiceover are generated first. You review them, then approve the animation and the final edit.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <div>
            <Label>Title</Label>
            <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Veteran — the belt (v1)" />
          </div>
          <div>
            <Label hint={<>Format: <code>[SCENE 1 — TITLE]</code>, then <code>VO: “…”</code> and <code>Visual: …</code>. Optional: <code>* Shot 1: …</code> bullets, <code>Transition: whip pan</code>, and a final <code>Visual direction</code> block applied to every shot.</>}>
              Script with visual direction
            </Label>
            <textarea className={`${inputCls} min-h-[420px] font-mono text-[13px] leading-relaxed`} value={script} onChange={(e) => setScript(e.target.value)} placeholder={"[SCENE 1 — THE BELT]\nVO: “A year in, the belt was tight.”\nVisual: Medium shot of …"} />
          </div>
          <div>
            <Label hint="Free text, added to every image and animation prompt. Transition words here set the defaults below (e.g. “whip pans between scenes, hard cuts in montages”).">
              Video style
            </Label>
            <textarea className={`${inputCls} min-h-[90px]`} value={style} onChange={(e) => setStyle(e.target.value)} placeholder="Pixar-style 3D, cinematic, emotional; slow dissolves between scenes, quick cuts in montages" />
          </div>
        </div>

        <div className="space-y-4">
          <Card className="space-y-3 p-4">
            <h3 className="font-medium">Script check</h3>
            {parsed.scenes.length ? (
              <>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <Stat n={parsed.scenes.length} l="scenes" />
                  <Stat n={shotCount} l="shots" />
                  <Stat n={`~${Math.round(estSeconds)}s`} l="length" />
                </div>
                <div className="max-h-64 space-y-1.5 overflow-auto pr-1 text-xs">
                  {parsed.scenes.map((s) => (
                    <div key={s.number} className="rounded-md bg-zinc-950 p-2">
                      <div className="font-medium text-zinc-200">
                        {s.number}. {s.title} {s.shots.length > 1 && <span className="text-violet-400">· {s.shots.length} shots</span>}
                      </div>
                      <div className="line-clamp-2 text-zinc-500">“{s.vo}”</div>
                    </div>
                  ))}
                </div>
                <div className="text-xs text-zinc-400">
                  Visual direction: {parsed.direction ? <span className="text-emerald-400">found, applied to all shots</span> : <span className="text-zinc-500">none</span>}
                </div>
                <div className="text-xs text-zinc-400">
                  Transitions: {TRANSITIONS[settings.sceneTransition].label} between scenes, {TRANSITIONS[settings.shotTransition].label.toLowerCase()} between shots
                </div>
              </>
            ) : (
              <div className="text-sm text-zinc-500">Scenes will appear here as you paste.</div>
            )}
            {parsed.warnings.slice(0, 4).map((w) => (
              <div key={w} className="text-xs text-amber-400">{w}</div>
            ))}
          </Card>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-lg font-semibold">Reference images</h2>
            <p className="text-sm text-zinc-400">Pick the characters, packaging and style refs for this ad. Each is used when its name or keywords appear in a shot, or in every shot if ticked.</p>
          </div>
          <div className="flex gap-2">
            {(["character", "product", "reference"] as const).map((k) => (
              <Button key={k} variant="secondary" onClick={() => setUploadKind(uploadKind === k ? null : k)}>+ {k}</Button>
            ))}
          </div>
        </div>
        {uploadKind && (
          <Card className="p-4">
            <AssetUploader kind={uploadKind} blob={blob} onDone={async () => { await reload(); setUploadKind(null); }} />
          </Card>
        )}
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-8">
          {imageAssets.map((a) => (
            <AssetTile key={a.id} a={a} selected={selected.includes(a.id)} onToggle={() => setSelected((s) => (s.includes(a.id) ? s.filter((x) => x !== a.id) : [...s, a.id]))} />
          ))}
          {assets && !imageAssets.length && <div className="col-span-full text-sm text-zinc-500">No references yet. Upload your character sheets and packaging shots.</div>}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Settings</h2>
        <SettingsForm
          value={settings}
          music={music}
          onChange={(s) => {
            if (s.sceneTransition !== settings.sceneTransition || s.shotTransition !== settings.shotTransition) setTouchedTransitions(true);
            setSettings(s);
          }}
        />
      </section>

      <div className="sticky bottom-0 -mx-6 flex items-center justify-end gap-3 border-t border-zinc-800 bg-zinc-950/90 px-6 py-4 backdrop-blur">
        <ErrorNote>{err}</ErrorNote>
        <Button loading={busy} onClick={submit} className="px-6">
          Generate stills & voiceover →
        </Button>
      </div>
    </div>
  );
}

function Stat({ n, l }: { n: number | string; l: string }) {
  return (
    <div className="rounded-md bg-zinc-950 py-2">
      <div className="text-lg font-semibold">{n}</div>
      <div className="text-[11px] text-zinc-500">{l}</div>
    </div>
  );
}
