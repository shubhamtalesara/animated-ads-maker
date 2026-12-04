import { getProject, getScenes, getShots } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";
import * as hf from "@/lib/higgsfield";
import { VIDEO_MODELS, planClipDurations } from "@/lib/models";
import { computePlan } from "@/lib/plan";

/** Seconds of video the animation step will generate, plus Higgsfield's own price estimate. */
export const GET = handle(async (_req: Request, ctx: RouteContext<"/api/projects/[id]/estimate">) => {
  const { id } = await ctx.params;
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "Not found");
  const [scenes, shots] = await Promise.all([getScenes(id), getShots(id)]);
  const plan = computePlan(scenes, shots, project.settings);
  const model = VIDEO_MODELS[project.settings.videoModel];
  const byShot = new Map(shots.map((s) => [s.id, s]));
  let seconds = 0;
  let requests = 0;
  plan.units.forEach((u, i) => {
    if (byShot.get(u.shotId)?.video_status === "done" && byShot.get(u.shotId)?.clip_url) return;
    const parts = planClipDurations(Math.max(1, plan.timeline.needed[i] - 0.5), model.durations);
    seconds += parts.reduce((a, b) => a + b, 0);
    requests += parts.length;
  });
  let pricing: string | null = null;
  let usd: number | null = null;
  try {
    const sample = model.build({ prompt: "estimate", imageUrl: "https://example.com/frame.png", duration: model.durations[0], resolution: project.settings.videoResolution });
    const e = await hf.estimate(model.endpoint, sample);
    pricing = e.pricing_description ?? null;
    if (e.usd) usd = (Number(e.usd) / model.durations[0]) * seconds;
    else {
      const m = pricing?.match(/audio off[^$]*\$([0-9.]+)/i) ?? pricing?.match(/\$([0-9.]+)\s*(?:per|\/)\s*s/i);
      if (m) usd = Number(m[1]) * seconds;
    }
  } catch {
    // Estimate is best-effort.
  }
  return json({ totalSec: plan.totalSec, videoSeconds: seconds, requests, usd, pricing, model: model.label });
});
