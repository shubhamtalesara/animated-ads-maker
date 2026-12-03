"use client";
import { useEffect, useState } from "react";
import type { ProjectSettings } from "@/lib/db";
import { api } from "@/lib/client";
import { IMAGE_MODELS, VIDEO_MODELS, type ImageModelId, type VideoModelId } from "@/lib/models";
import { TRANSITIONS, TRANSITION_KINDS, type TransitionKind } from "@/lib/transitions";
import type { Asset } from "./AssetLibrary";
import { Card, Label, inputCls } from "./ui";

type Voice = { voice_id: string; name: string; category?: string; preview_url?: string | null; labels?: Record<string, string> };
type Model = { model_id: string; name: string };

export function useVoices() {
  const [voices, setVoices] = useState<Voice[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [plan, setPlan] = useState<{ tier: string; used: number; limit: number } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<{ voices: Voice[]; models: Model[]; plan: typeof plan }>("/api/voices")
      .then((r) => {
        setVoices(r.voices);
        setModels(r.models);
        setPlan(r.plan);
      })
      .catch((e) => setErr((e as Error).message));
  }, []);
  return { voices, models, plan, err };
}

export function TransitionSelect({ value, onChange, className = "" }: { value: TransitionKind; onChange: (v: TransitionKind) => void; className?: string }) {
  return (
    <select className={`${inputCls} ${className}`} value={value} onChange={(e) => onChange(e.target.value as TransitionKind)}>
      {TRANSITION_KINDS.map((k) => (
        <option key={k} value={k}>
          {TRANSITIONS[k].label}
        </option>
      ))}
    </select>
  );
}

function Slider({ label, value, min, max, step, onChange, hint }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span className="text-zinc-200">{label}</span>
        <span className="tabular-nums text-zinc-400">{value.toFixed(2)}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-violet-500" />
      {hint && <div className="text-xs text-zinc-500">{hint}</div>}
    </div>
  );
}

export function SettingsForm({
  value,
  onChange,
  music,
  sections = ["voice", "images", "animation", "edit"],
}: {
  value: ProjectSettings;
  onChange: (s: ProjectSettings) => void;
  music: Asset[];
  sections?: ("voice" | "images" | "animation" | "edit")[];
}) {
  const { voices, models, plan, err } = useVoices();
  const free = plan?.tier === "free";
  const set = <K extends keyof ProjectSettings>(k: K, v: ProjectSettings[K]) => onChange({ ...value, [k]: v });
  const im = IMAGE_MODELS[value.imageModel];
  const vm = VIDEO_MODELS[value.videoModel];
  const voice = voices.find((v) => v.voice_id === value.voiceId);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {sections.includes("voice") && (
        <Card className="space-y-4 p-4">
          <h3 className="font-medium">Voiceover (ElevenLabs)</h3>
          {err && <div className="text-xs text-red-400">{err}</div>}
          <div>
            <Label>Voice</Label>
            <select
              className={inputCls}
              value={value.voiceId}
              onChange={(e) => onChange({ ...value, voiceId: e.target.value, voiceName: voices.find((v) => v.voice_id === e.target.value)?.name })}
            >
              <option value="">{voices.length ? "Choose a voice…" : "Loading voices…"}</option>
              {voices.map((v) => (
                <option key={v.voice_id} value={v.voice_id} disabled={free && v.category !== "premade"}>
                  {v.name}
                  {v.labels?.gender ? ` · ${v.labels.gender}` : ""}
                  {v.labels?.age ? ` · ${v.labels.age}` : ""}
                  {v.labels?.accent ? ` · ${v.labels.accent}` : ""}
                </option>
              ))}
            </select>
            {voice?.preview_url && <audio key={voice.voice_id} src={voice.preview_url} controls className="mt-2 h-8 w-full" />}
            {plan && (
              <div className={`mt-1 text-xs ${free ? "text-amber-400/90" : "text-zinc-500"}`}>
                ElevenLabs plan: {plan.tier} · {plan.used.toLocaleString()} / {plan.limit.toLocaleString()} characters used this month
                {free && ". Free plans can only use the premade voices via the API (library voices are greyed out)."}
              </div>
            )}
          </div>
          <div>
            <Label>Model</Label>
            <select className={inputCls} value={value.voiceModel} onChange={(e) => set("voiceModel", e.target.value)}>
              {!models.some((m) => m.model_id === value.voiceModel) && <option value={value.voiceModel}>{value.voiceModel}</option>}
              {models.map((m) => (
                <option key={m.model_id} value={m.model_id}>
                  {m.name} ({m.model_id})
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Slider label="Stability" value={value.stability} min={0} max={1} step={0.05} onChange={(v) => set("stability", v)} hint="Lower = more emotional range" />
            <Slider label="Similarity" value={value.similarity} min={0} max={1} step={0.05} onChange={(v) => set("similarity", v)} />
            <Slider label="Style exaggeration" value={value.styleExaggeration} min={0} max={1} step={0.05} onChange={(v) => set("styleExaggeration", v)} />
            <Slider label="Speed" value={value.speed} min={0.7} max={1.2} step={0.01} onChange={(v) => set("speed", v)} />
          </div>
        </Card>
      )}

      {sections.includes("images") && (
        <Card className="space-y-4 p-4">
          <h3 className="font-medium">Stills (Higgsfield)</h3>
          <div>
            <Label>Image model</Label>
            <select
              className={inputCls}
              value={value.imageModel}
              onChange={(e) => {
                const m = IMAGE_MODELS[e.target.value as ImageModelId];
                onChange({ ...value, imageModel: m.id, imageQuality: m.defaultQuality, imageResolution: m.defaultResolution });
              }}
            >
              {Object.values(IMAGE_MODELS).map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label>Quality</Label>
              <select className={inputCls} value={value.imageQuality} onChange={(e) => set("imageQuality", e.target.value)}>
                {im.qualities.map((q) => <option key={q}>{q}</option>)}
              </select>
            </div>
            <div>
              <Label>Resolution</Label>
              <select className={inputCls} value={value.imageResolution} onChange={(e) => set("imageResolution", e.target.value)}>
                {im.resolutions.map((q) => <option key={q}>{q}</option>)}
              </select>
            </div>
            <div>
              <Label>Variants / shot</Label>
              <select className={inputCls} value={value.variants} onChange={(e) => set("variants", Number(e.target.value))}>
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          </div>
          <p className="text-xs text-zinc-500">Each shot gets this many options to pick from in review. Shots written as “* Shot 1: …” bullets each get their own images.</p>
        </Card>
      )}

      {sections.includes("animation") && (
        <Card className="space-y-4 p-4">
          <h3 className="font-medium">Animation (Higgsfield image-to-video)</h3>
          <div>
            <Label>Video model</Label>
            <select
              className={inputCls}
              value={value.videoModel}
              onChange={(e) => {
                const m = VIDEO_MODELS[e.target.value as VideoModelId];
                onChange({ ...value, videoModel: m.id, videoResolution: m.defaultResolution });
              }}
            >
              {Object.values(VIDEO_MODELS).map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          </div>
          {vm.resolutions.length > 1 && (
            <div>
              <Label>Resolution</Label>
              <select className={inputCls} value={value.videoResolution} onChange={(e) => set("videoResolution", e.target.value)}>
                {vm.resolutions.map((r) => <option key={r}>{r}</option>)}
              </select>
            </div>
          )}
          <p className="text-xs text-zinc-500">
            Clip lengths follow the voiceover. Shots longer than the model&apos;s maximum ({vm.durations[vm.durations.length - 1]}s) are extended by animating again from the last frame.
          </p>
        </Card>
      )}

      {sections.includes("edit") && (
        <Card className="space-y-4 p-4">
          <h3 className="font-medium">Edit</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label hint="Default; scenes can override it">Between scenes</Label>
              <TransitionSelect value={value.sceneTransition} onChange={(v) => set("sceneTransition", v)} />
            </div>
            <div>
              <Label hint="Montage shots inside a scene">Between shots</Label>
              <TransitionSelect value={value.shotTransition} onChange={(v) => set("shotTransition", v)} />
            </div>
          </div>
          <div>
            <Label>Background music</Label>
            <select
              className={inputCls}
              value={value.musicTrackId ?? ""}
              onChange={(e) => set("musicTrackId", e.target.value || null)}
            >
              <option value="">No music</option>
              <option value="random">Random track from library</option>
              {music.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
            {!music.length && <div className="mt-1 text-xs text-amber-400/80">Your music library is empty. Add tracks in Library → Music.</div>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Slider label="Music volume" value={value.musicVolume} min={0} max={0.6} step={0.01} onChange={(v) => set("musicVolume", v)} hint="Ducks automatically under the voice" />
            <Slider label="Pause after each line (s)" value={value.scenePadding} min={0} max={2} step={0.05} onChange={(v) => set("scenePadding", v)} />
          </div>
          <div>
            <Label>Output</Label>
            <select className={inputCls} value={value.outputHeight} onChange={(e) => set("outputHeight", Number(e.target.value) as 1920 | 1280)}>
              <option value={1920}>1080 × 1920 (Full HD)</option>
              <option value={1280}>720 × 1280 (smaller files, faster render)</option>
            </select>
          </div>
        </Card>
      )}
    </div>
  );
}
