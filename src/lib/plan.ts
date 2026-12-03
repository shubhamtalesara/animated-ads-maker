import type { ProjectSettings, Scene, Shot } from "./db";
import { buildTimeline, type Timeline, type UnitInput } from "./timeline";

/** Lead-in silence before each VO line, in seconds. */
export const VO_LEAD = 0.15;
const SILENT_SCENE_SECONDS = 3;
const MIN_SHOT_SECONDS = 1.2;

export type Plan = {
  units: UnitInput[];
  timeline: Timeline;
  /** Where each scene's VO starts on the timeline. */
  vos: { sceneId: string; startSec: number }[];
  totalSec: number;
};

/**
 * Derive the edit from the voiceover: each scene lasts as long as its VO line
 * (plus breathing room); a scene's shots split that time evenly.
 */
export function computePlan(scenes: Scene[], shots: Shot[], s: ProjectSettings): Plan {
  const units: UnitInput[] = [];
  const vos: Plan["vos"] = [];
  const sceneStartUnit: number[] = [];

  scenes.forEach((scene, si) => {
    const sceneShots = shots.filter((x) => x.scene_id === scene.id).sort((a, b) => a.scene_shot_idx - b.scene_shot_idx);
    if (!sceneShots.length) return;
    const voLen = scene.vo_duration ?? 0;
    let len = voLen > 0 ? VO_LEAD + voLen + s.scenePadding : SILENT_SCENE_SECONDS;
    len = Math.max(len, sceneShots.length * MIN_SHOT_SECONDS);
    const per = len / sceneShots.length;
    sceneStartUnit[si] = units.length;
    const nextScene = scenes.slice(si + 1).find((sc) => shots.some((x) => x.scene_id === sc.id));
    sceneShots.forEach((shot, k) => {
      const last = k === sceneShots.length - 1;
      units.push({
        shotId: shot.id,
        duration: per,
        transitionOut: last ? (nextScene?.transition ?? "cut") : s.shotTransition,
      });
    });
  });

  const timeline = buildTimeline(units);
  scenes.forEach((scene, si) => {
    const u = sceneStartUnit[si];
    if (u === undefined || !scene.vo_url) return;
    const startFrame = u === 0 ? 0 : timeline.boundary[u - 1];
    vos.push({ sceneId: scene.id, startSec: startFrame / timeline.fps + VO_LEAD });
  });

  return { units, timeline, vos, totalSec: timeline.totalFrames / timeline.fps };
}
