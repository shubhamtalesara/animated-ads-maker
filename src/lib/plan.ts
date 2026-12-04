import type { ProjectSettings, Scene, Shot } from "./db";
import { buildTimeline, type Timeline, type UnitInput } from "./timeline";

export type Plan = {
  units: UnitInput[];
  timeline: Timeline;
  /** Where each scene's VO starts on the timeline. */
  vos: { sceneId: string; startSec: number }[];
  totalSec: number;
};

export const DEFAULT_CLIP_SECONDS = 5;

/**
 * Visual-only edit: every shot is on screen for the same length (settings.clipSeconds),
 * clips are joined with the scene / shot transitions. No voiceover, no music.
 */
export function computePlan(scenes: Scene[], shots: Shot[], s: ProjectSettings): Plan {
  const len = Math.max(2, s.clipSeconds ?? DEFAULT_CLIP_SECONDS);
  const units: UnitInput[] = [];
  scenes.forEach((scene, si) => {
    const sceneShots = shots.filter((x) => x.scene_id === scene.id).sort((a, b) => a.scene_shot_idx - b.scene_shot_idx);
    const nextScene = scenes.slice(si + 1).find((sc) => shots.some((x) => x.scene_id === sc.id));
    sceneShots.forEach((shot, k) => {
      const last = k === sceneShots.length - 1;
      units.push({
        shotId: shot.id,
        duration: len,
        transitionOut: last ? (nextScene?.transition ?? "cut") : s.shotTransition,
      });
    });
  });
  const timeline = buildTimeline(units);
  return { units, timeline, vos: [], totalSec: timeline.totalFrames / timeline.fps };
}
