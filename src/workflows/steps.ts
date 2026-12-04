/**
 * Durable steps. Each runs in its own function invocation, is retried on failure,
 * and must be safe to run twice (we use Higgsfield idempotency keys and DB state).
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { FatalError, RetryableError } from "workflow";
import {
  db,
  getProject,
  getProjectAssets,
  getScenes,
  getShots,
  newId,
  setProjectStatus,
  setStageDetail,
  type Asset,
  type ImageRow,
  type ProjectStatus,
  type Shot,
  type VideoPart,
} from "@/lib/db";
import { ElevenLabsError, textToSpeech } from "@/lib/elevenlabs";
import { probeDuration, withTempDir } from "@/lib/ffmpeg";
import * as hf from "@/lib/higgsfield";
import { IMAGE_MODELS, VIDEO_MODELS, planClipDurations } from "@/lib/models";
import { computePlan } from "@/lib/plan";
import { buildImagePrompt, buildVideoPrompt, selectRefs } from "@/lib/prompts";
import { sceneContextFor } from "@/lib/projects";
import { extractFrame, extractLastFrame, finalizeVideo, frameFor, normalizeShot, renderAudio, renderPiece } from "@/lib/render";
import { copyFromUrl, putFile } from "@/lib/storage";

function rethrow(e: unknown): never {
  if (e instanceof hf.HiggsfieldError || e instanceof ElevenLabsError) {
    if (e.retryable) {
      const after = e instanceof hf.HiggsfieldError && e.retryAfterSeconds ? e.retryAfterSeconds * 1000 : 20_000;
      throw new RetryableError(e.message, { retryAfter: after });
    }
    throw new FatalError(e.message);
  }
  throw e;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 1500);

// ───────────────────────── project status ─────────────────────────

export async function setStatusStep(projectId: string, status: ProjectStatus, detail?: string, error?: string) {
  "use step";
  await setProjectStatus(projectId, status, { stage_detail: detail ?? null, error: error ?? null });
}

export async function listIdsStep(projectId: string) {
  "use step";
  const [scenes, shots] = await Promise.all([getScenes(projectId), getShots(projectId)]);
  return {
    scenes: scenes.map((s) => ({ id: s.id, voDone: s.vo_status === "done" })),
    shots: shots.map((s) => ({
      id: s.id,
      imageDone: s.image_status === "done",
      videoDone: s.video_status === "done" && !!s.clip_url,
    })),
  };
}

export async function progressStep(projectId: string, label: string) {
  "use step";
  const shots = await getShots(projectId);
  const scenes = await getScenes(projectId);
  const img = shots.filter((s) => s.image_status === "done").length;
  const vid = shots.filter((s) => s.video_status === "done").length;
  const vo = scenes.filter((s) => s.vo_status === "done").length;
  const detail =
    label === "generating"
      ? `Images ${img}/${shots.length} shots · Voiceover ${vo}/${scenes.length} scenes`
      : `Animated ${vid}/${shots.length} shots`;
  await setStageDetail(projectId, detail);
}

/** End of stage 1: move to review, summarising anything that failed. */
export async function finishGenerationStep(projectId: string) {
  "use step";
  const [scenes, shots] = await Promise.all([getScenes(projectId), getShots(projectId)]);
  const badVo = scenes.filter((s) => s.vo_status === "failed");
  const badImg = shots.filter((s) => s.image_status === "failed");
  const problems: string[] = [];
  if (badVo.length) problems.push(`Voiceover failed for ${badVo.length} scene(s): ${badVo[0].vo_error}`);
  if (badImg.length) problems.push(`Stills failed for ${badImg.length} shot(s): ${badImg[0].image_error}`);
  await setProjectStatus(projectId, "review", {
    stage_detail: problems.length ? "Fix the items below, then regenerate them." : "Review the images and voiceover, then approve to animate.",
    error: problems.length ? problems.join("\n") : null,
  });
}

// ───────────────────────── voiceover ─────────────────────────

export async function voiceoverStep(sceneId: string) {
  "use step";
  const sql = await db();
  const [scene] = await sql<{ id: string; project_id: string; idx: number; vo_text: string }[]>`
    select id, project_id, idx, vo_text from scenes where id = ${sceneId}`;
  if (!scene) throw new FatalError(`scene ${sceneId} not found`);
  if (!scene.vo_text.trim()) {
    await sql`update scenes set vo_status = 'done', vo_url = null, vo_duration = null, vo_error = null where id = ${sceneId}`;
    return;
  }
  const project = await getProject(scene.project_id);
  if (!project) throw new FatalError("project not found");
  const s = project.settings;
  if (!s.voiceId) {
    await sql`update scenes set vo_status = 'failed', vo_error = 'No ElevenLabs voice selected' where id = ${sceneId}`;
    return;
  }
  const neighbours = await sql<{ idx: number; vo_text: string }[]>`
    select idx, vo_text from scenes where project_id = ${scene.project_id} and idx in (${scene.idx - 1}, ${scene.idx + 1})`;
  await sql`update scenes set vo_status = 'running', vo_error = null where id = ${sceneId}`;
  try {
    const audio = await textToSpeech({
      voiceId: s.voiceId,
      modelId: s.voiceModel,
      text: scene.vo_text,
      stability: s.stability,
      similarity: s.similarity,
      style: s.styleExaggeration,
      speed: s.speed,
      previousText: neighbours.find((n) => n.idx === scene.idx - 1)?.vo_text,
      nextText: neighbours.find((n) => n.idx === scene.idx + 1)?.vo_text,
    });
    const duration = await withTempDir(async (dir) => {
      const f = path.join(dir, "vo.mp3");
      await writeFile(f, audio);
      return probeDuration(f);
    });
    const url = await putFile(`projects/${scene.project_id}/vo/${sceneId}-${Date.now()}.mp3`, audio, "audio/mpeg");
    await sql`update scenes set vo_status = 'done', vo_url = ${url}, vo_duration = ${duration}, vo_error = null where id = ${sceneId}`;
  } catch (e) {
    if (e instanceof ElevenLabsError && e.retryable) rethrow(e);
    await sql`update scenes set vo_status = 'failed', vo_error = ${errMsg(e)} where id = ${sceneId}`;
  }
}

// ───────────────────────── images ─────────────────────────

async function refsForShot(shot: Shot, assets: Asset[], max: number) {
  const sql = await db();
  const [scene] = await sql<{ visual: string; title: string; vo_text: string }[]>`
    select visual, title, vo_text from scenes where id = ${shot.scene_id}`;
  const text = `${shot.image_prompt}\n${scene?.visual ?? ""}\n${scene?.title ?? ""}`;
  return { refs: selectRefs(text, assets, max), scene };
}

/** Submit N image variants for a shot (skips variants already submitted, so retries are safe). */
export async function submitImagesStep(shotId: string, batchId: string) {
  "use step";
  const sql = await db();
  const [shot] = await sql<Shot[]>`select * from shots where id = ${shotId}`;
  if (!shot) throw new FatalError("shot not found");
  const project = (await getProject(shot.project_id))!;
  const s = project.settings;
  const model = IMAGE_MODELS[s.imageModel];
  const assets = await getProjectAssets(project.id);
  const { refs, scene } = await refsForShot(shot, assets, model.maxRefs);
  const shotCount = (await sql`select count(*)::int as n from shots where scene_id = ${shot.scene_id}`)[0].n as number;
  const prompt = buildImagePrompt({
    description: shot.image_prompt,
    sceneContext: sceneContextFor(scene?.visual ?? "", shotCount),
    sceneTitle: scene?.title ?? "",
    direction: project.direction,
    style: project.style,
    refs,
  });
  const imageUrls = await Promise.all(refs.map((r) => hf.publicInputUrl(r.url)));
  await sql`update shots set image_status = 'running', image_error = null, ref_ids = ${sql.json(refs.map((r) => r.id))} where id = ${shotId}`;

  for (let v = 0; v < Math.max(1, s.variants); v++) {
    const imageId = `${batchId}-${v}`;
    const existing = await sql<ImageRow[]>`select * from images where id = ${imageId}`;
    if (existing[0]?.request_id) continue;
    if (!existing[0]) await sql`insert into images (id, shot_id, status) values (${imageId}, ${shotId}, 'queued')`;
    try {
      const r = await hf.submit(
        model.endpoint,
        model.build({ prompt, imageUrls, quality: s.imageQuality, resolution: s.imageResolution }),
        imageId,
      );
      await sql`update images set request_id = ${r.request_id}, status = ${r.status} where id = ${imageId}`;
    } catch (e) {
      if (e instanceof hf.HiggsfieldError && e.retryable) rethrow(e);
      await sql`update images set status = 'failed', error = ${errMsg(e)} where id = ${imageId}`;
    }
  }
}

/** Poll this batch's image requests; copy finished images into our storage. Returns true when all are terminal. */
export async function pollImagesStep(shotId: string, batchId: string): Promise<boolean> {
  "use step";
  const sql = await db();
  const rows = await sql<ImageRow[]>`select * from images where shot_id = ${shotId} and id like ${batchId + "-%"}`;
  let allDone = true;
  for (const row of rows) {
    if (["completed", "failed", "nsfw", "canceled"].includes(row.status)) continue;
    if (!row.request_id) {
      allDone = false;
      continue;
    }
    let r: hf.HfRequest;
    try {
      r = await hf.status(row.request_id);
    } catch (e) {
      if (e instanceof hf.HiggsfieldError && !e.retryable) {
        await sql`update images set status = 'failed', error = ${errMsg(e)} where id = ${row.id}`;
        continue;
      }
      allDone = false;
      continue;
    }
    if (r.status === "completed") {
      const out = hf.outputUrl(r);
      if (!out) {
        await sql`update images set status = 'failed', error = 'No image in result' where id = ${row.id}`;
        continue;
      }
      const ext = out.split("?")[0].split(".").pop()?.toLowerCase() ?? "png";
      const url = await copyFromUrl(out, `projects/shots/${shotId}/${row.id}.${["png", "jpg", "jpeg", "webp"].includes(ext) ? ext : "png"}`);
      await sql`update images set status = 'completed', url = ${url}, error = null where id = ${row.id}`;
    } else if (r.status === "failed" || r.status === "nsfw" || r.status === "canceled") {
      const err = r.status === "nsfw" ? "Blocked by Higgsfield content moderation — try rewording the prompt" : r.error || r.status;
      await sql`update images set status = ${r.status}, error = ${err} where id = ${row.id}`;
    } else {
      if (r.status !== row.status) await sql`update images set status = ${r.status} where id = ${row.id}`;
      allDone = false;
    }
  }
  if (allDone) {
    const ok = await sql<ImageRow[]>`select * from images where shot_id = ${shotId} and id like ${batchId + "-%"} and status = 'completed' order by id`;
    if (ok.length) {
      await sql`update shots set image_status = 'done', image_error = null,
        selected_image_id = coalesce(
          (select selected_image_id from shots where id = ${shotId} and selected_image_id is not null
            and exists (select 1 from images where id = shots.selected_image_id and status = 'completed')),
          ${ok[0].id}),
        approved = false
        where id = ${shotId}`;
    } else {
      const failed = await sql<ImageRow[]>`select * from images where shot_id = ${shotId} and id like ${batchId + "-%"}`;
      const anyOld = await sql`select 1 from images where shot_id = ${shotId} and status = 'completed' limit 1`;
      await sql`update shots set image_status = ${anyOld.length ? "done" : "failed"},
        image_error = ${failed.map((f) => f.error).filter(Boolean)[0] ?? "Image generation failed"} where id = ${shotId}`;
    }
  }
  return allDone;
}

// ───────────────────────── planning ─────────────────────────

/** Compute the edit from VO durations; store each shot's needed clip length. Returns total seconds. */
export async function planStep(projectId: string) {
  "use step";
  const project = (await getProject(projectId))!;
  const [scenes, shots] = await Promise.all([getScenes(projectId), getShots(projectId)]);
  const plan = computePlan(scenes, shots, project.settings);
  const sql = await db();
  await sql`update projects set plan = ${sql.json(plan as never)}, updated_at = now() where id = ${projectId}`;
  for (const [i, u] of plan.units.entries()) {
    await sql`update shots set planned_duration = ${plan.timeline.needed[i]} where id = ${u.shotId}`;
  }
  return { totalSec: plan.totalSec, pieces: plan.timeline.pieces.length };
}

// ───────────────────────── animation ─────────────────────────

/** Decide the clip parts for a shot (long shots are chained continuations). Returns part count. */
export async function prepareVideoStep(shotId: string): Promise<number> {
  "use step";
  const sql = await db();
  const [shot] = await sql<Shot[]>`select * from shots where id = ${shotId}`;
  const project = (await getProject(shot.project_id))!;
  const model = VIDEO_MODELS[project.settings.videoModel];
  // Transitions overlap neighbouring clips slightly; up to ~0.5s is covered by holding the last frame
  // rather than paying for an extra second of generation.
  const needed = Math.max(1, (shot.planned_duration ?? 5) - 0.5);
  const durations = planClipDurations(needed, model.durations);
  const unchanged =
    shot.video_parts.length === durations.length &&
    shot.video_parts.every((p, i) => p.duration === durations[i] && p.status !== "failed" && p.status !== "nsfw");
  if (!unchanged) {
    const parts: VideoPart[] = durations.map((d) => ({ duration: d, request_id: null, status: "pending", url: null, error: null }));
    await sql`update shots set video_parts = ${sql.json(parts as never)} where id = ${shotId}`;
  }
  await sql`update shots set video_status = 'running', video_error = null where id = ${shotId}`;
  return durations.length;
}

export async function submitVideoPartStep(shotId: string, part: number, attempt: number) {
  "use step";
  const sql = await db();
  const [shot] = await sql<Shot[]>`select * from shots where id = ${shotId}`;
  const parts = shot.video_parts;
  const p = parts[part];
  if (p.request_id && !["failed", "nsfw", "canceled"].includes(p.status)) return;
  const project = (await getProject(shot.project_id))!;
  const model = VIDEO_MODELS[project.settings.videoModel];

  let startUrl: string;
  if (part === 0) {
    const [img] = await sql<ImageRow[]>`select * from images where id = ${shot.selected_image_id}`;
    if (!img?.url) throw new FatalError("No approved image for this shot");
    startUrl = await hf.publicInputUrl(img.url);
  } else {
    const prev = parts[part - 1];
    if (!prev.url) throw new FatalError("Previous clip part missing");
    startUrl = await withTempDir(async (dir) => {
      const f = path.join(dir, "last.png");
      await extractLastFrame(prev.url!, f);
      const bytes = await readFile(f);
      const stored = await putFile(`projects/shots/${shotId}/frame-${part}.png`, bytes, "image/png");
      return hf.publicInputUrl(stored);
    });
  }
  const [scene] = await sql<{ visual: string }[]>`select visual from scenes where id = ${shot.scene_id}`;
  const shotCount = (await sql`select count(*)::int as n from shots where scene_id = ${shot.scene_id}`)[0].n as number;
  let prompt = buildVideoPrompt(
    {
      description: shot.video_prompt,
      sceneContext: sceneContextFor(scene?.visual ?? "", shotCount),
      direction: project.direction,
      style: project.style,
    },
    model.maxPromptChars,
  );
  if (part > 0) prompt = `Continue the same shot seamlessly from this frame. ${prompt}`.slice(0, model.maxPromptChars);

  try {
    const r = await hf.submit(
      model.endpoint,
      model.build({ prompt, imageUrl: startUrl, duration: p.duration, resolution: project.settings.videoResolution }),
      `${shotId}-p${part}-${attempt}-${(shot.video_parts[part].duration ?? 0)}-${shot.selected_image_id}`,
    );
    parts[part] = { ...p, request_id: r.request_id, status: r.status, error: null, start_image_url: startUrl };
  } catch (e) {
    if (e instanceof hf.HiggsfieldError && e.retryable) rethrow(e);
    parts[part] = { ...p, status: "failed", error: errMsg(e) };
  }
  await sql`update shots set video_parts = ${sql.json(parts as never)} where id = ${shotId}`;
}

/** Returns "pending" | "completed" | "failed". */
export async function pollVideoPartStep(shotId: string, part: number): Promise<"pending" | "completed" | "failed"> {
  "use step";
  const sql = await db();
  const [shot] = await sql<Shot[]>`select * from shots where id = ${shotId}`;
  const parts = shot.video_parts;
  const p = parts[part];
  if (p.status === "completed" && p.url) return "completed";
  if (["failed", "nsfw", "canceled"].includes(p.status)) return "failed";
  if (!p.request_id) return "failed";
  let r: hf.HfRequest;
  try {
    r = await hf.status(p.request_id);
  } catch (e) {
    if (e instanceof hf.HiggsfieldError && !e.retryable) {
      parts[part] = { ...p, status: "failed", error: errMsg(e) };
      await sql`update shots set video_parts = ${sql.json(parts as never)} where id = ${shotId}`;
      return "failed";
    }
    return "pending";
  }
  if (r.status === "completed") {
    const out = hf.outputUrl(r);
    if (!out) {
      parts[part] = { ...p, status: "failed", error: "No video in result" };
    } else {
      const url = await copyFromUrl(out, `projects/shots/${shotId}/part-${part}-${Date.now()}.mp4`, "video/mp4");
      parts[part] = { ...p, status: "completed", url, error: null };
    }
  } else if (r.status === "failed" || r.status === "nsfw" || r.status === "canceled") {
    parts[part] = {
      ...p,
      status: r.status,
      error: r.status === "nsfw" ? "Blocked by Higgsfield content moderation" : r.error || r.status,
    };
  } else {
    if (r.status !== p.status) {
      parts[part] = { ...p, status: r.status };
      await sql`update shots set video_parts = ${sql.json(parts as never)} where id = ${shotId}`;
    }
    return "pending";
  }
  await sql`update shots set video_parts = ${sql.json(parts as never)} where id = ${shotId}`;
  return parts[part].status === "completed" ? "completed" : "failed";
}

export async function failShotVideoStep(shotId: string, message: string) {
  "use step";
  const sql = await db();
  const [shot] = await sql<Shot[]>`select video_parts from shots where id = ${shotId}`;
  const err = shot?.video_parts.map((p) => p.error).filter(Boolean)[0] ?? message;
  await sql`update shots set video_status = 'failed', video_error = ${err} where id = ${shotId}`;
}

/** Join the parts and conform to 1080×1920 @ 30fps. */
export async function finishShotClipStep(shotId: string) {
  "use step";
  const sql = await db();
  const [shot] = await sql<Shot[]>`select * from shots where id = ${shotId}`;
  const project = (await getProject(shot.project_id))!;
  const urls = shot.video_parts.map((p) => p.url!).filter(Boolean);
  const f = frameFor(project.settings.outputHeight);
  const { url, duration } = await withTempDir(async (dir) => {
    const out = path.join(dir, "clip.mp4");
    await normalizeShot(urls, f, out);
    const duration = await probeDuration(out);
    const url = await putFile(`projects/${project.id}/clips/${shotId}-${Date.now()}.mp4`, { filePath: out }, "video/mp4");
    return { url, duration };
  });
  await sql`update shots set clip_url = ${url}, clip_duration = ${duration}, video_status = 'done', video_error = null where id = ${shotId}`;
}
finishShotClipStep.maxRetries = 2;

// ───────────────────────── render ─────────────────────────

export async function renderPieceStep(projectId: string, index: number): Promise<string> {
  "use step";
  const project = (await getProject(projectId))!;
  const plan = project.plan!;
  const piece = plan.timeline.pieces[index];
  const shots = await getShots(projectId);
  const byId = new Map(shots.map((s) => [s.id, s]));
  const clipUrls = plan.units.map((u) => byId.get(u.shotId)?.clip_url ?? "");
  const need = piece.kind === "body" ? [piece.unit] : [piece.from, piece.to];
  for (const i of need) if (!clipUrls[i]) throw new FatalError(`Shot ${i + 1} has no animated clip`);
  const f = frameFor(project.settings.outputHeight);
  return withTempDir(async (dir) => {
    const out = path.join(dir, `piece-${index}.mp4`);
    await renderPiece(piece, clipUrls, f, out);
    return putFile(`projects/${projectId}/render/piece-${String(index).padStart(4, "0")}-${Date.now()}.mp4`, { filePath: out }, "video/mp4");
  });
}
renderPieceStep.maxRetries = 2;

export async function renderAudioStep(projectId: string): Promise<string> {
  "use step";
  const project = (await getProject(projectId))!;
  const plan = project.plan!;
  const scenes = await getScenes(projectId);
  const voUrl = new Map(scenes.map((s) => [s.id, s.vo_url]));
  const vos = plan.vos.filter((v) => voUrl.get(v.sceneId)).map((v) => ({ url: voUrl.get(v.sceneId)!, startSec: v.startSec }));

  let music: { url: string; volume: number } | null = null;
  const sql = await db();
  const pick = project.settings.musicTrackId;
  if (pick) {
    const tracks =
      pick === "random"
        ? await sql<Asset[]>`select * from assets where kind = 'music' order by random() limit 1`
        : await sql<Asset[]>`select * from assets where id = ${pick} and kind = 'music'`;
    if (tracks[0]) music = { url: tracks[0].url, volume: project.settings.musicVolume };
  }
  return withTempDir(async (dir) => {
    const out = path.join(dir, "audio.m4a");
    await renderAudio(vos, plan.totalSec, music, out);
    return putFile(`projects/${projectId}/render/audio-${Date.now()}.m4a`, { filePath: out }, "audio/mp4");
  });
}
renderAudioStep.maxRetries = 2;

export async function finalizeStep(projectId: string, pieceUrls: string[]) {
  "use step";
  const project = (await getProject(projectId))!;
  const { url, thumb, duration } = await withTempDir(async (dir) => {
    const out = path.join(dir, "final.mp4");
    await finalizeVideo(pieceUrls, dir, out);
    const duration = await probeDuration(out);
    const safeTitle = project.title.replace(/[^a-zA-Z0-9-_ ]/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "ad";
    const url = await putFile(`projects/${projectId}/final/${safeTitle}.mp4`, { filePath: out }, "video/mp4");
    const tf = path.join(dir, "thumb.jpg");
    await extractFrame(out, Math.min(1, duration / 2), tf);
    const thumb = await putFile(`projects/${projectId}/final/thumb-${Date.now()}.jpg`, await readFile(tf), "image/jpeg");
    return { url, thumb, duration };
  });
  const sql = await db();
  await sql`update projects set final_url = ${url}, thumb_url = ${thumb}, final_duration = ${duration},
    status = 'done', stage_detail = null, error = null, updated_at = now() where id = ${projectId}`;
}
finalizeStep.maxRetries = 2;

export async function newBatchIdStep(): Promise<string> {
  "use step";
  return newId();
}
