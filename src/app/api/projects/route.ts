import { db, type Project, type ProjectSettings } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";
import { createProject, defaultSettings } from "@/lib/projects";

export const GET = handle(async () => {
  const sql = await db();
  const rows = await sql<(Project & { shot_count: number; scene_count: number })[]>`
    select p.id, p.title, p.status, p.stage_detail, p.error, p.final_url, p.final_duration, p.thumb_url,
      p.created_at, p.updated_at,
      (select count(*)::int from scenes s where s.project_id = p.id) as scene_count,
      (select count(*)::int from shots s where s.project_id = p.id) as shot_count
    from projects p order by p.created_at desc limit 200`;
  return json({ projects: rows });
});

export const POST = handle(async (req: Request) => {
  const body = (await req.json()) as {
    title?: string;
    script?: string;
    style?: string;
    settings?: Partial<ProjectSettings>;
    assetIds?: string[];
  };
  if (!body.script?.trim()) throw new HttpError(400, "Script is required");
  const settings = { ...defaultSettings(body.style ?? ""), ...(body.settings ?? {}) } as ProjectSettings;
  if (!settings.voiceId) throw new HttpError(400, "Pick an ElevenLabs voice");
  try {
    const id = await createProject({
      title: body.title?.trim() ?? "",
      script: body.script,
      style: body.style ?? "",
      settings,
      assetIds: body.assetIds ?? [],
    });
    return json({ id });
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e));
  }
});
