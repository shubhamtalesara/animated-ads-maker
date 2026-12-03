"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Asset } from "@/components/AssetLibrary";
import { useAssets } from "@/components/AssetLibrary";
import { SettingsForm, TransitionSelect } from "@/components/SettingsForm";
import { Button, Card, ErrorNote, StatusBadge, inputCls } from "@/components/ui";
import { api, downloadUrl, fmtDuration } from "@/lib/client";
import type { ImageRow, Project, Scene, Shot } from "@/lib/db";
import { IMAGE_MODELS, VIDEO_MODELS } from "@/lib/models";
import { TRANSITIONS } from "@/lib/transitions";

type Data = {
  project: Omit<Project, "plan"> & { total_seconds: number | null };
  scenes: Scene[];
  shots: Shot[];
  assets: Asset[];
  images: ImageRow[];
};

type Estimate = { totalSec: number; videoSeconds: number; requests: number; usd: number | null; pricing: string | null; model: string };

const BUSY = ["generating", "animating", "rendering"];

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [actionErr, setActionErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<Data>(`/api/projects/${id}`).then(
        (d) => {
          setData(d);
          setErr("");
        },
        (e) => setErr((e as Error).message),
      ),
    [id],
  );

  const working =
    !!data &&
    (BUSY.includes(data.project.status) ||
      data.shots.some((s) => s.image_status === "running" || s.video_status === "running") ||
      data.scenes.some((s) => s.vo_status === "running"));

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    const t = setInterval(load, working ? 4000 : 15000);
    return () => clearInterval(t);
  }, [load, working]);

  const status = data?.project.status;
  // Re-estimate only when something that affects cost changes (status, VO timing, clips done).
  const costKey = data
    ? [
        status,
        data.project.settings.videoModel,
        ...data.scenes.map((s) => s.vo_duration ?? 0),
        ...data.shots.map((s) => `${s.selected_image_id ? 1 : 0}${s.clip_url ? 1 : 0}`),
      ].join("|")
    : "";
  useEffect(() => {
    if (!costKey) return;
    if (status === "review" || status === "failed" || status === "done") {
      api<Estimate>(`/api/projects/${id}/estimate`).then(setEstimate, () => setEstimate(null));
    }
  }, [costKey, status, id]);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setActionErr("");
    try {
      await fn();
      await load();
    } catch (e) {
      setActionErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const imagesByShot = useMemo(() => {
    const m = new Map<string, ImageRow[]>();
    for (const img of data?.images ?? []) m.set(img.shot_id, [...(m.get(img.shot_id) ?? []), img]);
    return m;
  }, [data?.images]);

  const { assets: library } = useAssets();
  const music = (library ?? []).filter((a) => a.kind === "music");

  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!data) return <div className="text-sm text-zinc-500">Loading…</div>;
  const { project, scenes, shots } = data;
  const allImagesReady = shots.length > 0 && shots.every((s) => s.selected_image_id);
  const allVoReady = scenes.every((s) => !s.vo_text.trim() || s.vo_status === "done");
  const allClips = shots.every((s) => s.clip_url);
  const canAnimate = !BUSY.includes(project.status) && allImagesReady && allVoReady;
  const busyNow = BUSY.includes(project.status);

  return (
    <div className="space-y-6">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href="/" className="text-xs text-zinc-500 hover:text-zinc-300">← All ads</Link>
          <h1 className="mt-1 text-2xl font-semibold">{project.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-zinc-400">
            <StatusBadge status={project.status} />
            {project.stage_detail && <span>{project.stage_detail}</span>}
            <span>
              {scenes.length} scenes · {shots.length} shots
              {project.total_seconds ? ` · ${fmtDuration(project.total_seconds)}` : ""}
            </span>
            <span className="text-zinc-600">
              {IMAGE_MODELS[project.settings.imageModel]?.label.split(" (")[0]} → {VIDEO_MODELS[project.settings.videoModel]?.label.split(" (")[0]}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setShowSettings((v) => !v)}>{showSettings ? "Hide settings" : "Settings"}</Button>
          {(project.status === "draft" || (project.status === "failed" && !allImagesReady)) && (
            <Button loading={busy === "gen"} onClick={() => run("gen", () => api(`/api/projects/${id}/generate`, { method: "POST", json: {} }))}>
              Generate stills & voiceover
            </Button>
          )}
          {project.status === "done" && allClips && (
            <Button variant="secondary" loading={busy === "render"} onClick={() => run("render", () => api(`/api/projects/${id}/render`, { method: "POST" }))}>
              Re-render edit
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={async () => {
              if (!confirm("Delete this ad and everything generated for it?")) return;
              await api(`/api/projects/${id}`, { method: "DELETE" });
              router.push("/");
            }}
          >
            Delete
          </Button>
        </div>
      </div>

      <ErrorNote>{project.error}</ErrorNote>
      <ErrorNote>{actionErr}</ErrorNote>

      {showSettings && (
        <ProjectSettingsPanel data={data} music={music} onSaved={load} disabled={busyNow} />
      )}

      {/* ── Final video ── */}
      {project.final_url && (
        <Card className="grid gap-6 p-5 md:grid-cols-[300px_1fr]">
          <video src={project.final_url} poster={project.thumb_url ?? undefined} controls playsInline className="aspect-[9/16] w-full rounded-lg bg-black" />
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold">Final video</h2>
              <p className="text-sm text-zinc-400">
                {fmtDuration(project.final_duration)} · {project.settings.outputHeight === 1920 ? "1080×1920" : "720×1280"} · H.264 + AAC
                {project.status !== "done" && " · an updated version is being made"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a href={downloadUrl(project.final_url)} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium hover:bg-violet-500">Download MP4</a>
              <a href={project.final_url} target="_blank" rel="noreferrer" className="rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm hover:bg-zinc-700">Open in new tab</a>
            </div>
            <p className="text-xs text-zinc-500">
              To change music, transitions or timing, edit them in Settings and click <b>Re-render edit</b>. That reuses the
              existing clips, so it costs nothing. To redo one clip, use <b>Re-animate</b> on that shot.
            </p>
          </div>
        </Card>
      )}

      {/* ── Approval bar ── */}
      {(project.status === "review" || (project.status === "failed" && allImagesReady) || (project.status === "done" && !allClips)) && (
        <Card className="flex flex-wrap items-center justify-between gap-4 border-violet-900/60 bg-violet-950/30 p-4">
          <div className="text-sm">
            <div className="font-medium text-zinc-100">
              {allImagesReady && allVoReady ? "Ready to animate" : "Waiting for stills / voiceover"}
            </div>
            <div className="text-zinc-400">
              Pick the best image for each shot and check the voiceover. Animation is the expensive step.
              {estimate && (
                <>
                  {" "}≈ <b className="text-zinc-200">{Math.round(estimate.videoSeconds)}s</b> of video in {estimate.requests} clip request(s)
                  {estimate.usd != null && <> · ≈ <b className="text-zinc-200">${estimate.usd.toFixed(2)}</b></>}
                  {" "}· final length ≈ {fmtDuration(estimate.totalSec)}
                </>
              )}
            </div>
          </div>
          <Button
            disabled={!canAnimate}
            loading={busy === "animate"}
            onClick={() => {
              if (!confirm(`Animate ${shots.filter((s) => !s.clip_url).length} shot(s) with ${VIDEO_MODELS[project.settings.videoModel].label} and render the final video?`)) return;
              run("animate", () => api(`/api/projects/${id}/animate`, { method: "POST", json: {} }));
            }}
          >
            Approve → Animate & render
          </Button>
        </Card>
      )}

      {/* ── Scenes ── */}
      <div className="space-y-5">
        {scenes.map((scene, si) => (
          <SceneCard
            key={scene.id}
            scene={scene}
            first={si === 0}
            shots={shots.filter((s) => s.scene_id === scene.id)}
            imagesByShot={imagesByShot}
            assets={data.assets}
            locked={busyNow}
            onReload={load}
            onZoom={setLightbox}
            projectStatus={project.status}
          />
        ))}
      </div>

      {lightbox && (
        <button className="fixed inset-0 z-50 grid place-items-center bg-black/90 p-6" onClick={() => setLightbox(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lightbox} alt="" className="max-h-full max-w-full rounded-lg" />
        </button>
      )}
    </div>
  );
}

function SceneCard({
  scene,
  first,
  shots,
  imagesByShot,
  assets,
  locked,
  onReload,
  onZoom,
  projectStatus,
}: {
  scene: Scene;
  first: boolean;
  shots: Shot[];
  imagesByShot: Map<string, ImageRow[]>;
  assets: Asset[];
  locked: boolean;
  onReload: () => Promise<void>;
  onZoom: (url: string) => void;
  projectStatus: string;
}) {
  const [vo, setVo] = useState(scene.vo_text);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // Reset the editor when the saved text changes on the server.
  const [savedVo, setSavedVo] = useState(scene.vo_text);
  if (savedVo !== scene.vo_text) {
    setSavedVo(scene.vo_text);
    setVo(scene.vo_text);
  }
  const dirty = vo !== scene.vo_text;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-zinc-800 bg-zinc-900 px-4 py-3">
        <div className="font-semibold">
          <span className="text-zinc-500">Scene {scene.number}</span> {scene.title}
        </div>
        {!first && (
          <div className="ml-auto flex items-center gap-2 text-xs text-zinc-400">
            Transition in
            <TransitionSelect
              className="!w-40 !py-1 !text-xs"
              value={scene.transition}
              onChange={async (t) => {
                await api(`/api/scenes/${scene.id}`, { method: "POST", json: { action: "update", transition: t } });
                onReload();
              }}
            />
          </div>
        )}
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-[320px_1fr]">
        {/* Voiceover */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium uppercase tracking-wide text-zinc-500">Voiceover</span>
            <StatusBadge status={scene.vo_status === "done" ? "done" : scene.vo_status} />
          </div>
          <textarea className={`${inputCls} min-h-[80px]`} value={vo} onChange={(e) => setVo(e.target.value)} disabled={locked} />
          {scene.vo_url && <audio key={scene.vo_url} src={scene.vo_url} controls className="h-8 w-full" />}
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>{scene.vo_duration ? `${scene.vo_duration.toFixed(1)}s` : ""}</span>
            <Button
              variant="secondary"
              className="!px-2.5 !py-1 !text-xs"
              loading={busy}
              disabled={locked}
              onClick={async () => {
                setBusy(true);
                setErr("");
                try {
                  await api(`/api/scenes/${scene.id}`, { method: "POST", json: { action: "regenerate-vo", vo_text: vo } });
                  await onReload();
                } catch (e) {
                  setErr((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {dirty ? "Save & regenerate" : "Regenerate VO"}
            </Button>
          </div>
          {scene.vo_error && <div className="text-xs text-red-400">{scene.vo_error}</div>}
          {err && <div className="text-xs text-red-400">{err}</div>}
          {projectStatus === "done" && dirty && <div className="text-xs text-amber-400">Changing VO after animation changes timing. Re-render afterwards.</div>}
        </div>

        {/* Shots */}
        <div className="space-y-4">
          {shots.map((shot) => (
            <ShotRow
              key={shot.id}
              shot={shot}
              multi={shots.length > 1}
              images={imagesByShot.get(shot.id) ?? []}
              assets={assets}
              locked={locked}
              onReload={onReload}
              onZoom={onZoom}
            />
          ))}
        </div>
      </div>
    </Card>
  );
}

function ShotRow({
  shot,
  multi,
  images,
  assets,
  locked,
  onReload,
  onZoom,
}: {
  shot: Shot;
  multi: boolean;
  images: ImageRow[];
  assets: Asset[];
  locked: boolean;
  onReload: () => Promise<void>;
  onZoom: (url: string) => void;
}) {
  const [imagePrompt, setImagePrompt] = useState(shot.image_prompt);
  const [videoPrompt, setVideoPrompt] = useState(shot.video_prompt);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState({ i: shot.image_prompt, v: shot.video_prompt });
  if (saved.i !== shot.image_prompt || saved.v !== shot.video_prompt) {
    setSaved({ i: shot.image_prompt, v: shot.video_prompt });
    setImagePrompt(shot.image_prompt);
    setVideoPrompt(shot.video_prompt);
  }

  const act = async (key: string, body: unknown) => {
    setBusy(key);
    setErr("");
    try {
      await api(`/api/shots/${shot.id}`, { method: "POST", json: body });
      await onReload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const done = images.filter((i) => i.status === "completed" && i.url);
  const pending = images.filter((i) => ["queued", "in_progress"].includes(i.status));
  // Only surface failures newer than the latest success (older batches are history).
  const lastOk = done.length ? done[done.length - 1].created_at : "";
  const failed = images.filter((i) => ["failed", "nsfw"].includes(i.status) && i.created_at > lastOk).slice(-2);
  const selectedUrl = done.find((i) => i.id === shot.selected_image_id)?.url ?? undefined;
  const refs = assets.filter((a) => shot.ref_ids?.includes(a.id));

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        {multi && <span className="font-medium text-violet-300">Shot {shot.scene_shot_idx + 1}</span>}
        <StatusBadge status={shot.image_status === "done" ? "done" : shot.image_status} />
        <span className="text-zinc-500">stills</span>
        {shot.video_status !== "pending" && (
          <>
            <StatusBadge status={shot.video_status === "done" ? "done" : shot.video_status} />
            <span className="text-zinc-500">
              clip
              {shot.video_parts?.length > 1 && ` (${shot.video_parts.filter((p) => p.status === "completed").length}/${shot.video_parts.length} parts)`}
            </span>
          </>
        )}
        {refs.length > 0 && (
          <span className="ml-auto flex items-center gap-1 text-zinc-500">
            refs:
            {refs.map((r) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={r.id} src={r.url} alt={r.label} title={r.label} className="h-6 w-6 rounded object-cover" />
            ))}
          </span>
        )}
      </div>

      <div className="flex gap-3 overflow-x-auto pb-1">
        {done.map((img) => {
          const sel = shot.selected_image_id === img.id;
          return (
            <div key={img.id} className="shrink-0">
              <button
                type="button"
                disabled={locked}
                onClick={() => !sel && act("select", { action: "select", imageId: img.id })}
                className={`relative block w-28 overflow-hidden rounded-md ring-2 transition ${sel ? "ring-violet-500" : "ring-transparent hover:ring-zinc-600"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.url!} alt="" className="aspect-[9/16] w-full object-cover" />
                {sel && <span className="absolute left-1 top-1 rounded bg-violet-600 px-1.5 text-[10px] font-medium">SELECTED</span>}
              </button>
              <button className="mt-1 w-full text-center text-[10px] text-zinc-500 hover:text-zinc-300" onClick={() => onZoom(img.url!)}>
                view
              </button>
            </div>
          );
        })}
        {pending.map((img) => (
          <div key={img.id} className="grid aspect-[9/16] w-28 shrink-0 place-items-center rounded-md border border-dashed border-zinc-700 text-[11px] text-zinc-500">
            <span className="animate-pulse">{img.status === "queued" ? "queued…" : "generating…"}</span>
          </div>
        ))}
        {shot.clip_url && (
          <div className="shrink-0">
            <video src={shot.clip_url} poster={selectedUrl} className="aspect-[9/16] w-28 rounded-md bg-black object-cover" muted loop playsInline controls preload="metadata" />
            <div className="mt-1 text-center text-[10px] text-zinc-500">clip {fmtDuration(shot.clip_duration)}</div>
          </div>
        )}
        {!done.length && !pending.length && shot.image_status !== "running" && (
          <div className="grid aspect-[9/16] w-28 shrink-0 place-items-center rounded-md border border-dashed border-zinc-800 text-[11px] text-zinc-600">no images</div>
        )}
      </div>

      {(shot.image_error || shot.video_error || failed.length > 0) && (
        <div className="mt-2 space-y-0.5 text-xs text-red-400">
          {shot.image_status === "failed" && shot.image_error && <div>Images: {shot.image_error}</div>}
          {shot.video_status === "failed" && shot.video_error && <div>Animation: {shot.video_error}</div>}
          {shot.image_status !== "failed" && failed.map((f) => f.error && <div key={f.id} className="text-red-400/70">A variant failed: {f.error}</div>)}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="text-xs text-zinc-400 hover:text-white" onClick={() => setOpen((v) => !v)}>
          {open ? "▾ Hide prompts" : "▸ Edit prompts"}
        </button>
        <div className="ml-auto flex gap-2">
          <Button
            variant="secondary"
            className="!px-2.5 !py-1 !text-xs"
            loading={busy === "regen"}
            disabled={locked || shot.image_status === "running"}
            onClick={() => act("regen", { action: "regenerate", image_prompt: imagePrompt })}
          >
            {imagePrompt !== shot.image_prompt ? "Save & regenerate stills" : "More stills"}
          </Button>
          {shot.clip_url && (
            <Button
              variant="secondary"
              className="!px-2.5 !py-1 !text-xs"
              loading={busy === "reset"}
              disabled={locked}
              onClick={() => {
                if (confirm("Discard this clip? It will be animated again (and charged) next time you click Animate & render.")) act("reset", { action: "reset-video" });
              }}
            >
              Re-animate
            </Button>
          )}
        </div>
      </div>

      {open && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div>
            <div className="mb-1 text-xs text-zinc-500">Image prompt (shot description; Visual direction and style are added automatically)</div>
            <textarea className={`${inputCls} min-h-[120px] text-xs`} value={imagePrompt} onChange={(e) => setImagePrompt(e.target.value)} disabled={locked} />
          </div>
          <div>
            <div className="mb-1 text-xs text-zinc-500">Animation prompt (action + camera move)</div>
            <textarea className={`${inputCls} min-h-[120px] text-xs`} value={videoPrompt} onChange={(e) => setVideoPrompt(e.target.value)} disabled={locked} />
          </div>
          {(imagePrompt !== shot.image_prompt || videoPrompt !== shot.video_prompt) && (
            <div className="md:col-span-2">
              <Button
                variant="secondary"
                className="!px-2.5 !py-1 !text-xs"
                loading={busy === "save"}
                onClick={() => act("save", { action: "update", image_prompt: imagePrompt, video_prompt: videoPrompt })}
              >
                Save prompts
              </Button>
            </div>
          )}
        </div>
      )}
      {err && <div className="mt-2 text-xs text-red-400">{err}</div>}
    </div>
  );
}

function ProjectSettingsPanel({ data, music, onSaved, disabled }: { data: Data; music: Asset[]; onSaved: () => Promise<void>; disabled: boolean }) {
  const [settings, setSettings] = useState(data.project.settings);
  const [style, setStyle] = useState(data.project.style);
  const [direction, setDirection] = useState(data.project.direction);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const voiceChanged =
    settings.voiceId !== data.project.settings.voiceId ||
    settings.voiceModel !== data.project.settings.voiceModel ||
    settings.speed !== data.project.settings.speed ||
    settings.stability !== data.project.settings.stability;

  return (
    <div className="space-y-4">
      <Card className="grid gap-4 p-4 md:grid-cols-2">
        <div>
          <div className="mb-1 text-sm font-medium">Video style</div>
          <textarea className={`${inputCls} min-h-[100px]`} value={style} onChange={(e) => setStyle(e.target.value)} />
        </div>
        <div>
          <div className="mb-1 text-sm font-medium">Visual direction (from script)</div>
          <textarea className={`${inputCls} min-h-[100px] text-xs`} value={direction} onChange={(e) => setDirection(e.target.value)} />
        </div>
        <p className="text-xs text-zinc-500 md:col-span-2">Style and direction changes apply to stills and clips generated from now on.</p>
      </Card>
      <SettingsForm value={settings} onChange={setSettings} music={music} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          loading={busy}
          disabled={disabled}
          onClick={async () => {
            setBusy(true);
            setErr("");
            try {
              await api(`/api/projects/${data.project.id}`, { method: "PATCH", json: { settings, style, direction } });
              if (voiceChanged && confirm("Voice settings changed. Regenerate the voiceover for all scenes now?")) {
                await api(`/api/projects/${data.project.id}/generate`, {
                  method: "POST",
                  json: { sceneIds: data.scenes.map((s) => s.id) },
                });
              }
              await onSaved();
            } catch (e) {
              setErr((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Save settings
        </Button>
        <span className="text-xs text-zinc-500">
          Music, volume, transitions, pauses and output size only need <b>Re-render edit</b>, so there are no new generation costs. Current
          transitions: {TRANSITIONS[settings.sceneTransition].label} / {TRANSITIONS[settings.shotTransition].label}.
        </span>
        <ErrorNote>{err}</ErrorNote>
      </div>
    </div>
  );
}
