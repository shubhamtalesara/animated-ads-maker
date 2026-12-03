import { start } from "workflow/api";
import { db, type Shot } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";
import { generateAssetsWorkflow } from "@/workflows/pipeline";

type Body =
  | { action: "select"; imageId: string }
  | { action: "update"; image_prompt?: string; video_prompt?: string }
  | { action: "regenerate"; image_prompt?: string }
  | { action: "reset-video" };

export const POST = handle(async (req: Request, ctx: RouteContext<"/api/shots/[id]">) => {
  const { id } = await ctx.params;
  const sql = await db();
  const [shot] = await sql<Shot[]>`select * from shots where id = ${id}`;
  if (!shot) throw new HttpError(404, "Shot not found");
  const body = (await req.json()) as Body;

  switch (body.action) {
    case "select": {
      const ok = await sql`select 1 from images where id = ${body.imageId} and shot_id = ${id} and status = 'completed'`;
      if (!ok.length) throw new HttpError(400, "Image not found");
      // A new start frame invalidates the existing clip.
      const changed = shot.selected_image_id !== body.imageId;
      await sql`update shots set selected_image_id = ${body.imageId}
        ${changed ? sql`, video_status = 'pending', clip_url = null, video_parts = '[]'` : sql``}
        where id = ${id}`;
      return json({ ok: true });
    }
    case "update": {
      await sql`update shots set
        image_prompt = ${body.image_prompt ?? shot.image_prompt},
        video_prompt = ${body.video_prompt ?? shot.video_prompt}
        where id = ${id}`;
      return json({ ok: true });
    }
    case "regenerate": {
      if (body.image_prompt !== undefined) {
        await sql`update shots set image_prompt = ${body.image_prompt} where id = ${id}`;
      }
      await sql`update shots set image_status = 'running', image_error = null where id = ${id}`;
      const run = await start(generateAssetsWorkflow, [shot.project_id, { shotIds: [id] }]);
      return json({ runId: run.runId });
    }
    case "reset-video": {
      await sql`update shots set video_status = 'pending', clip_url = null, video_parts = '[]', video_error = null where id = ${id}`;
      return json({ ok: true });
    }
    default:
      throw new HttpError(400, "Unknown action");
  }
});
