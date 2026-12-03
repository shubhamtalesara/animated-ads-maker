import { start } from "workflow/api";
import { getProject } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";
import { generateAssetsWorkflow } from "@/workflows/pipeline";

/** Stage 1: generate stills (N variants per shot) + voiceover. */
export const POST = handle(async (req: Request, ctx: RouteContext<"/api/projects/[id]/generate">) => {
  const { id } = await ctx.params;
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "Not found");
  const body = (await req.json().catch(() => ({}))) as { shotIds?: string[]; sceneIds?: string[]; all?: boolean };
  if (!body.shotIds?.length && !body.sceneIds?.length && ["generating", "animating", "rendering"].includes(project.status)) {
    throw new HttpError(409, `Already ${project.status}`);
  }
  const run = await start(generateAssetsWorkflow, [id, body]);
  return json({ runId: run.runId });
});
