import postgres from "postgres";
import type { ImageModelId, VideoModelId } from "./models";
import type { TransitionKind } from "./transitions";
import type { Plan } from "./plan";

declare global {
  var __sql: postgres.Sql | undefined;
  var __schemaReady: Promise<void> | undefined;
}

function client(): postgres.Sql {
  if (!globalThis.__sql) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error("DATABASE_URL is not set (add a Postgres database, e.g. Neon from the Vercel Marketplace).");
    globalThis.__sql = postgres(url, {
      max: 5,
      idle_timeout: 20,
      prepare: false, // works with pgbouncer / Neon pooled URLs
      ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require",
      onnotice: () => {},
    });
  }
  return globalThis.__sql;
}

const SCHEMA = `
create table if not exists projects (
  id text primary key,
  title text not null,
  script text not null,
  style text not null default '',
  direction text not null default '',
  settings jsonb not null,
  status text not null default 'draft',
  stage_detail text,
  error text,
  run_id text,
  final_url text,
  final_duration real,
  thumb_url text,
  cost_estimate_usd real,
  plan jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists assets (
  id text primary key,
  project_id text references projects(id) on delete cascade,
  kind text not null,
  label text not null default '',
  keywords text not null default '',
  always boolean not null default false,
  url text not null,
  content_type text not null default '',
  duration real,
  created_at timestamptz not null default now()
);
create table if not exists project_assets (
  project_id text not null references projects(id) on delete cascade,
  asset_id text not null references assets(id) on delete cascade,
  primary key (project_id, asset_id)
);
create table if not exists scenes (
  id text primary key,
  project_id text not null references projects(id) on delete cascade,
  idx int not null,
  number int not null,
  title text not null default '',
  vo_text text not null default '',
  visual text not null default '',
  transition text not null default 'crossfade',
  vo_url text,
  vo_duration real,
  vo_status text not null default 'pending',
  vo_error text
);
create table if not exists shots (
  id text primary key,
  project_id text not null references projects(id) on delete cascade,
  scene_id text not null references scenes(id) on delete cascade,
  idx int not null,
  scene_shot_idx int not null,
  description text not null default '',
  image_prompt text not null default '',
  video_prompt text not null default '',
  ref_ids jsonb not null default '[]',
  selected_image_id text,
  image_status text not null default 'pending',
  image_error text,
  video_status text not null default 'pending',
  video_error text,
  clip_url text,
  clip_duration real,
  planned_duration real,
  video_parts jsonb not null default '[]',
  approved boolean not null default false
);
create table if not exists images (
  id text primary key,
  shot_id text not null references shots(id) on delete cascade,
  url text,
  request_id text,
  status text not null default 'queued',
  error text,
  created_at timestamptz not null default now()
);
create index if not exists scenes_project on scenes(project_id, idx);
create index if not exists shots_project on shots(project_id, idx);
create index if not exists images_shot on images(shot_id, created_at);
`;

/** Tagged-template SQL client. Ensures the schema exists on first use. */
export async function db(): Promise<postgres.Sql> {
  const sql = client();
  if (!globalThis.__schemaReady) {
    globalThis.__schemaReady = sql.unsafe(SCHEMA).then(() => undefined);
    globalThis.__schemaReady.catch(() => {
      globalThis.__schemaReady = undefined;
    });
  }
  await globalThis.__schemaReady;
  return sql;
}

export type ProjectSettings = {
  imageModel: ImageModelId;
  imageQuality: string;
  imageResolution: string;
  variants: number;
  videoModel: VideoModelId;
  videoResolution: string;
  voiceId: string;
  voiceName?: string;
  voiceModel: string;
  stability: number;
  similarity: number;
  styleExaggeration: number;
  speed: number;
  musicTrackId: string | null; // asset id, "random", or null for no music
  musicVolume: number; // 0..1 relative to VO
  sceneTransition: TransitionKind;
  shotTransition: TransitionKind;
  scenePadding: number; // seconds of breathing room after each VO line
  outputHeight: 1920 | 1280;
  /** Length of each shot on screen, in seconds (visual-only edit, no voiceover). */
  clipSeconds?: number;
};

export type ProjectStatus =
  | "draft"
  | "generating" // images + voiceover
  | "review"
  | "animating"
  | "rendering"
  | "done"
  | "failed";

export type Project = {
  id: string;
  title: string;
  script: string;
  style: string;
  direction: string;
  settings: ProjectSettings;
  status: ProjectStatus;
  stage_detail: string | null;
  error: string | null;
  run_id: string | null;
  final_url: string | null;
  final_duration: number | null;
  thumb_url: string | null;
  cost_estimate_usd: number | null;
  plan: Plan | null;
  created_at: string;
  updated_at: string;
};

export type Asset = {
  id: string;
  project_id: string | null;
  kind: "character" | "product" | "reference" | "music";
  label: string;
  keywords: string;
  always: boolean;
  url: string;
  content_type: string;
  duration: number | null;
  created_at: string;
};

export type Scene = {
  id: string;
  project_id: string;
  idx: number;
  number: number;
  title: string;
  vo_text: string;
  visual: string;
  transition: TransitionKind;
  vo_url: string | null;
  vo_duration: number | null;
  vo_status: "pending" | "running" | "done" | "failed";
  vo_error: string | null;
};

export type Shot = {
  id: string;
  project_id: string;
  scene_id: string;
  idx: number;
  scene_shot_idx: number;
  description: string;
  image_prompt: string;
  video_prompt: string;
  ref_ids: string[];
  selected_image_id: string | null;
  image_status: "pending" | "running" | "done" | "failed";
  image_error: string | null;
  video_status: "pending" | "running" | "done" | "failed";
  video_error: string | null;
  clip_url: string | null;
  clip_duration: number | null;
  planned_duration: number | null;
  video_parts: VideoPart[];
  approved: boolean;
};

export type VideoPart = {
  duration: number;
  request_id: string | null;
  status: "pending" | "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";
  url: string | null;
  error: string | null;
  start_image_url?: string | null;
};

export type ImageRow = {
  id: string;
  shot_id: string;
  url: string | null;
  request_id: string | null;
  status: "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";
  error: string | null;
  created_at: string;
};

export function newId(): string {
  return crypto.randomUUID();
}

export async function getProject(id: string): Promise<Project | null> {
  const sql = await db();
  const rows = await sql<Project[]>`select * from projects where id = ${id}`;
  return rows[0] ?? null;
}

export async function setProjectStatus(
  id: string,
  status: ProjectStatus,
  extra: { stage_detail?: string | null; error?: string | null } = {},
) {
  const sql = await db();
  await sql`update projects set status = ${status},
    stage_detail = ${extra.stage_detail ?? null},
    error = ${extra.error ?? null},
    updated_at = now() where id = ${id}`;
}

export async function setStageDetail(id: string, detail: string) {
  const sql = await db();
  await sql`update projects set stage_detail = ${detail}, updated_at = now() where id = ${id}`;
}

export async function getScenes(projectId: string): Promise<Scene[]> {
  const sql = await db();
  return sql<Scene[]>`select * from scenes where project_id = ${projectId} order by idx`;
}

export async function getShots(projectId: string): Promise<Shot[]> {
  const sql = await db();
  return sql<Shot[]>`select * from shots where project_id = ${projectId} order by idx`;
}

export async function getProjectAssets(projectId: string): Promise<Asset[]> {
  const sql = await db();
  return sql<Asset[]>`select a.* from assets a
    join project_assets pa on pa.asset_id = a.id
    where pa.project_id = ${projectId} order by a.created_at`;
}
