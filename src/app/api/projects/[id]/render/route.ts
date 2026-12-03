import { start } from "workflow/api";
import { db, getProject, getShots } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";
import { renderWorkflow } from "@/workflows/pipeline";

/** Re-render the edit (music, transitions, timing) from existing clips — no new generation cost. */
export const POST = handle(async (_req: Request, ctx: RouteContext<"/api/projects/[id]/render">) => {
  const { id } = await ctx.params;
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "Not found");
  if (["generating", "animating", "rendering"].includes(project.status)) throw new HttpError(409, `Already ${project.status}`);
  const shots = await getShots(id);
  const missing = shots.filter((s) => !s.clip_url);
  if (missing.length) throw new HttpError(400, `${missing.length} shot(s) are not animated yet — use "Animate & render".`);
  const sql = await db();
  await sql`update projects set status = 'rendering', stage_detail = 'Starting…', error = null where id = ${id}`;
  const run = await start(renderWorkflow, [id]);
  return json({ runId: run.runId });
});
