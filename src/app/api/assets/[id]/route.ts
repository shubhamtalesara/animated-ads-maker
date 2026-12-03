import { db, type Asset } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";

export const PATCH = handle(async (req: Request, ctx: RouteContext<"/api/assets/[id]">) => {
  const { id } = await ctx.params;
  const body = (await req.json()) as Partial<Asset>;
  const sql = await db();
  const [a] = await sql<Asset[]>`select * from assets where id = ${id}`;
  if (!a) throw new HttpError(404, "Not found");
  await sql`update assets set
    label = ${body.label ?? a.label},
    keywords = ${body.keywords ?? a.keywords},
    always = ${body.always ?? a.always},
    kind = ${body.kind ?? a.kind}
    where id = ${id}`;
  return json({ ok: true });
});

export const DELETE = handle(async (_req: Request, ctx: RouteContext<"/api/assets/[id]">) => {
  const { id } = await ctx.params;
  const sql = await db();
  await sql`delete from assets where id = ${id}`;
  return json({ ok: true });
});
