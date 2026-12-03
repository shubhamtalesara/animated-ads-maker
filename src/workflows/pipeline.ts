import { sleep } from "workflow";
import { start } from "workflow/api";
import {
  failShotVideoStep,
  finishGenerationStep,
  finalizeStep,
  finishShotClipStep,
  listIdsStep,
  newBatchIdStep,
  planStep,
  pollImagesStep,
  pollVideoPartStep,
  prepareVideoStep,
  progressStep,
  renderAudioStep,
  renderPieceStep,
  setStatusStep,
  submitImagesStep,
  submitVideoPartStep,
  voiceoverStep,
} from "./steps";

const CHUNK = 8;

async function inChunks<T>(items: T[], size: number, fn: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.allSettled(items.slice(i, i + size).map(fn));
  }
}

/** Poll with gentle backoff: 6s → 20s, until `check` says done or `maxMinutes` pass. */
async function pollUntil(check: () => Promise<boolean>, maxMinutes: number): Promise<boolean> {
  let waited = 0;
  let delay = 6;
  while (waited < maxMinutes * 60) {
    if (await check()) return true;
    await sleep(`${delay}s`);
    waited += delay;
    delay = Math.min(20, Math.round(delay * 1.4));
  }
  return check();
}

// ───────────────────────── stage 1: images + voiceover ─────────────────────────

/** One shot: submit N variants, wait for them, store them. */
export async function shotImagesWorkflow(shotId: string) {
  "use workflow";
  const batchId = await newBatchIdStep();
  await submitImagesStep(shotId, batchId);
  await pollUntil(() => pollImagesStep(shotId, batchId), 40);
  return shotId;
}

/**
 * Generate stills and voiceover. With no options: everything not yet done (first run).
 * With ids: only those (used by "regenerate" buttons during review).
 */
export async function generateAssetsWorkflow(
  projectId: string,
  opts: { shotIds?: string[]; sceneIds?: string[]; all?: boolean } = {},
) {
  "use workflow";
  const targeted = Boolean(opts.shotIds?.length || opts.sceneIds?.length);
  const ids = await listIdsStep(projectId);
  const shotIds = targeted ? (opts.shotIds ?? []) : ids.shots.filter((s) => opts.all || !s.imageDone).map((s) => s.id);
  const sceneIds = targeted ? (opts.sceneIds ?? []) : ids.scenes.filter((s) => opts.all || !s.voDone).map((s) => s.id);

  if (!targeted) await setStatusStep(projectId, "generating", "Generating images and voiceover…");

  const voJob = (async () => {
    for (const id of sceneIds) await voiceoverStep(id); // sequential: keeps ElevenLabs within concurrency limits
  })();

  const runs = [];
  for (const id of shotIds) runs.push(await start(shotImagesWorkflow, [id]));
  const imgJob = Promise.allSettled(runs.map((r) => r.returnValue));

  await Promise.all([voJob, imgJob]);
  if (!targeted) await finishGenerationStep(projectId);
}

// ───────────────────────── stage 2: animate ─────────────────────────

/** One shot: animate the approved still (chaining continuation clips for long shots). */
export async function shotVideoWorkflow(shotId: string) {
  "use workflow";
  const parts = await prepareVideoStep(shotId);
  for (let p = 0; p < parts; p++) {
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      await submitVideoPartStep(shotId, p, attempt);
      const last = { result: "pending" as "pending" | "completed" | "failed" };
      await pollUntil(async () => {
        last.result = await pollVideoPartStep(shotId, p);
        return last.result !== "pending";
      }, 90);
      ok = last.result === "completed";
    }
    if (!ok) {
      await failShotVideoStep(shotId, `Clip part ${p + 1} failed`);
      return { shotId, ok: false };
    }
  }
  await finishShotClipStep(shotId);
  return { shotId, ok: true };
}

/** Plan the edit, animate every shot that needs it, then render the final video. */
export async function animateWorkflow(projectId: string, opts: { shotIds?: string[]; force?: boolean } = {}) {
  "use workflow";
  await setStatusStep(projectId, "animating", "Planning the edit from voiceover timing…");
  await planStep(projectId);
  const ids = await listIdsStep(projectId);
  const todo = opts.shotIds?.length
    ? opts.shotIds
    : ids.shots.filter((s) => opts.force || !s.videoDone).map((s) => s.id);

  const results: { shotId: string; ok: boolean }[] = [];
  for (let i = 0; i < todo.length; i += 25) {
    const runs = [];
    for (const id of todo.slice(i, i + 25)) runs.push(await start(shotVideoWorkflow, [id]));
    const settled = await Promise.allSettled(runs.map((r) => r.returnValue));
    settled.forEach((s, k) =>
      results.push(s.status === "fulfilled" ? s.value : { shotId: todo[i + k], ok: false }),
    );
    await progressStep(projectId, "animating");
  }
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    await setStatusStep(
      projectId,
      "failed",
      undefined,
      `${failed.length} shot(s) failed to animate. Open them below to retry, then click "Animate & render" again (finished shots are kept).`,
    );
    return { ok: false };
  }
  await renderProject(projectId);
  return { ok: true };
}

// ───────────────────────── stage 3: render ─────────────────────────

async function renderProject(projectId: string) {
  await setStatusStep(projectId, "rendering", "Rendering shots and transitions…");
  const { pieces } = await planStep(projectId);
  const urls: string[] = new Array(pieces);
  const indexes = Array.from({ length: pieces }, (_, i) => i);
  await inChunks(indexes, CHUNK, async (i) => {
    urls[i] = await renderPieceStep(projectId, i);
  });
  if (urls.some((u) => !u)) {
    await setStatusStep(projectId, "failed", undefined, "Some timeline pieces failed to render. Click Re-render to try again.");
    return;
  }
  try {
    await setStatusStep(projectId, "rendering", "Mixing voiceover and music…");
    const audio = await renderAudioStep(projectId);
    await setStatusStep(projectId, "rendering", "Assembling the final video…");
    await finalizeStep(projectId, urls, audio);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await setStatusStep(projectId, "failed", undefined, `Render failed: ${msg.slice(0, 800)}`);
  }
}

/** Re-render only (e.g. after changing music, transitions, or regenerating one clip). */
export async function renderWorkflow(projectId: string) {
  "use workflow";
  await renderProject(projectId);
}
