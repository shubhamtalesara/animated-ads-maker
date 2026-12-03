import { db, getProject, getProjectAssets, getScenes, getShots, type ImageRow, type ProjectSettings } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";

export const GET = handle(async (_req: Request, ctx: RouteContext<"/api/projects/[id]">) => {
  const { id } = await ctx.params;
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "Not found");
  const sql = await db();
  const [scenes, shots, assets, images] = await Promise.all([
    getScenes(id),
    getShots(id),
    getProjectAssets(id),
    sql<ImageRow[]>`select i.* from images i join shots s on s.id = i.shot_id where s.project_id = ${id} order by i.created_at, i.id`,
  ]);
  const { plan, ...rest } = project;
  return json({
    project: { ...rest, total_seconds: plan?.totalSec ?? null },
    scenes,
    shots,
    assets,
    images,
  });
});

export const PATCH = handle(async (req: Request, ctx: RouteContext<"/api/projects/[id]">) => {
  const { id } = await ctx.params;
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "Not found");
  const body = (await req.json()) as {
    title?: string;
    style?: string;
    direction?: string;
    settings?: Partial<ProjectSettings>;
    assetIds?: string[];
  };
  const sql = await db();
  const settings = { ...project.settings, ...(body.settings ?? {}) };
  await sql`update projects set
    title = ${body.title ?? project.title},
    style = ${body.style ?? project.style},
    direction = ${body.direction ?? project.direction},
    settings = ${sql.json(settings as never)},
    updated_at = now()
    where id = ${id}`;
  if (body.assetIds) {
    await sql`delete from project_assets where project_id = ${id}`;
    for (const a of body.assetIds) {
      await sql`insert into project_assets (project_id, asset_id) values (${id}, ${a}) on conflict do nothing`;
    }
  }
  if (body.settings?.sceneTransition && body.settings.sceneTransition !== project.settings.sceneTransition) {
    // Changing the default scene transition applies it to every scene (edit single scenes afterwards).
    await sql`update scenes set transition = ${body.settings.sceneTransition} where project_id = ${id}`;
  }
  return json({ ok: true });
});

export const DELETE = handle(async (_req: Request, ctx: RouteContext<"/api/projects/[id]">) => {
  const { id } = await ctx.params;
  const sql = await db();
  await sql`delete from projects where id = ${id}`;
  return json({ ok: true });
});
