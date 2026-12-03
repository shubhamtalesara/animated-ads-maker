import { start } from "workflow/api";
import { db, getProject, getShots } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";
import { animateWorkflow } from "@/workflows/pipeline";

/** Stage 2+3: animate approved stills, then render the final video. */
export const POST = handle(async (req: Request, ctx: RouteContext<"/api/projects/[id]/animate">) => {
  const { id } = await ctx.params;
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "Not found");
  if (["generating", "animating", "rendering"].includes(project.status)) throw new HttpError(409, `Already ${project.status}`);
  const body = (await req.json().catch(() => ({}))) as { shotIds?: string[]; force?: boolean };
  const shots = await getShots(id);
  const missing = shots.filter((s) => !s.selected_image_id);
  if (missing.length) throw new HttpError(400, `${missing.length} shot(s) have no image yet.`);
  const sql = await db();
  const noVo = await sql`select number from scenes where project_id = ${id} and vo_text <> '' and vo_status <> 'done'`;
  if (noVo.length) throw new HttpError(400, `Voiceover missing for scene(s) ${noVo.map((r) => r.number).join(", ")}.`);
  if (body.shotIds?.length) {
    await sql`update shots set video_status = 'pending' where id in ${sql(body.shotIds)} and project_id = ${id}`;
  }
  await sql`update shots set approved = true where project_id = ${id}`;
  await sql`update projects set status = 'animating', stage_detail = 'Starting…', error = null where id = ${id}`;
  const run = await start(animateWorkflow, [id, { shotIds: body.shotIds, force: body.force }]);
  await sql`update projects set run_id = ${run.runId} where id = ${id}`;
  return json({ runId: run.runId });
});
