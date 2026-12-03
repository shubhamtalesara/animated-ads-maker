import { handle, HttpError, json } from "@/lib/api";
import { extFromType, putFile, usingBlob } from "@/lib/storage";

/** Local-dev upload (when no Blob store is configured). */
export const POST = handle(async (request: Request) => {
  if (usingBlob()) throw new HttpError(400, "Use Blob client uploads");
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "file missing");
  const ext = file.name.split(".").pop() || extFromType(file.type);
  const url = await putFile(`uploads/${crypto.randomUUID()}.${ext}`, Buffer.from(await file.arrayBuffer()), file.type);
  return json({ url, contentType: file.type });
});
