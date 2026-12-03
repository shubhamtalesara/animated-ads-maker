import { db, newId, type Asset } from "@/lib/db";
import { handle, HttpError, json } from "@/lib/api";
import { probeDuration } from "@/lib/ffmpeg";
import { ffmpegInput, usingBlob } from "@/lib/storage";

export const GET = handle(async () => {
  const sql = await db();
  const assets = await sql<Asset[]>`select * from assets order by created_at desc`;
  return json({ assets, blob: usingBlob() });
});

export const POST = handle(async (req: Request) => {
  const body = (await req.json()) as Partial<Asset>;
  if (!body.url) throw new HttpError(400, "url is required");
  const kind = body.kind ?? "reference";
  if (!["character", "product", "reference", "music"].includes(kind)) throw new HttpError(400, "bad kind");
  let duration: number | null = null;
  if (kind === "music") {
    try {
      duration = await probeDuration(ffmpegInput(body.url));
    } catch {
      throw new HttpError(400, "Could not read that audio file");
    }
  }
  const sql = await db();
  const row = {
    id: newId(),
    project_id: null,
    kind,
    label: body.label?.trim() ?? "",
    keywords: body.keywords?.trim() ?? "",
    always: Boolean(body.always),
    url: body.url,
    content_type: body.content_type ?? "",
    duration,
  };
  await sql`insert into assets ${sql(row)}`;
  return json({ asset: row });
});
