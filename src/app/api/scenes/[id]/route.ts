import { start } from "workflow/api";
import { db, type Scene } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";
import { TRANSITION_KINDS, type TransitionKind } from "@/lib/transitions";
import { generateAssetsWorkflow } from "@/workflows/pipeline";

type Body =
  | { action: "update"; vo_text?: string; transition?: TransitionKind }
  | { action: "regenerate-vo"; vo_text?: string };

export const POST = handle(async (req: Request, ctx: RouteContext<"/api/scenes/[id]">) => {
  const { id } = await ctx.params;
  const sql = await db();
  const [scene] = await sql<Scene[]>`select * from scenes where id = ${id}`;
  if (!scene) throw new HttpError(404, "Scene not found");
  const body = (await req.json()) as Body;
  if (body.action === "update") {
    if (body.transition && !TRANSITION_KINDS.includes(body.transition)) throw new HttpError(400, "Unknown transition");
    await sql`update scenes set
      vo_text = ${body.vo_text ?? scene.vo_text},
      transition = ${body.transition ?? scene.transition}
      ${body.vo_text !== undefined && body.vo_text !== scene.vo_text ? sql`, vo_status = 'pending'` : sql``}
      where id = ${id}`;
    return json({ ok: true });
  }
  if (body.action === "regenerate-vo") {
    if (body.vo_text !== undefined) await sql`update scenes set vo_text = ${body.vo_text} where id = ${id}`;
    await sql`update scenes set vo_status = 'running', vo_error = null where id = ${id}`;
    const run = await start(generateAssetsWorkflow, [scene.project_id, { sceneIds: [id] }]);
    return json({ runId: run.runId });
  }
  throw new HttpError(400, "Unknown action");
});
