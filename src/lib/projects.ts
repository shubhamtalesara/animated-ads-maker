import { db, newId, type ProjectSettings } from "./db";
import { DEFAULT_IMAGE_MODEL, DEFAULT_VIDEO_MODEL, IMAGE_MODELS, VIDEO_MODELS } from "./models";
import { parseScript } from "./parser";
import { defaultsFromStyle, sceneTransition } from "./transitions";

export function defaultSettings(style = ""): ProjectSettings {
  const t = defaultsFromStyle(style);
  return {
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
    musicTrackId: null,
    musicVolume: 0.22,
    sceneTransition: t.scene,
    shotTransition: t.shot,
    scenePadding: 0.5,
    outputHeight: 1920,
    clipSeconds: 5,
  };
}

export async function createProject(input: {
  title: string;
  script: string;
  style: string;
  settings: ProjectSettings;
  assetIds: string[];
}): Promise<string> {
  const parsed = parseScript(input.script);
  if (!parsed.scenes.length) throw new Error(parsed.warnings.join(" "));
  const sql = await db();
  const id = newId();
  await sql.begin(async (tx) => {
    await tx`insert into projects ${tx({
      id,
      title: input.title || parsed.scenes[0]?.title || "Untitled ad",
      script: input.script,
      style: input.style,
      direction: parsed.direction,
      settings: tx.json(input.settings as never) as never,
      status: "draft",
    })}`;
    for (const assetId of input.assetIds) {
      await tx`insert into project_assets (project_id, asset_id) values (${id}, ${assetId}) on conflict do nothing`;
    }
    let shotIdx = 0;
    for (const [i, sc] of parsed.scenes.entries()) {
      const sceneId = newId();
      await tx`insert into scenes ${tx({
        id: sceneId,
        project_id: id,
        idx: i,
        number: sc.number,
        title: sc.title,
        vo_text: sc.vo,
        visual: sc.visual,
        transition: sceneTransition(sc.transition, sc.visual, input.settings.sceneTransition),
      })}`;
      for (const [k, shot] of sc.shots.entries()) {
        await tx`insert into shots ${tx({
          id: newId(),
          project_id: id,
          scene_id: sceneId,
          idx: shotIdx++,
          scene_shot_idx: k,
          description: shot.description,
          image_prompt: shot.description,
          video_prompt: shot.description,
        })}`;
      }
    }
  });
  return id;
}

/** The scene-level context string for a shot (montage intro text for multi-shot scenes). */
export function sceneContextFor(visual: string, shotCount: number): string {
  if (shotCount <= 1) return "";
  return visual
    .split("\n")
    .filter((l) => !/^Shot \d+:/.test(l))
    .join(" ")
    .trim();
}
