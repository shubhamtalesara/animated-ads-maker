import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { handle, json } from "@/lib/api";

/** Issues short-lived tokens so the browser uploads straight to Vercel Blob (no 4.5 MB function limit). */
export const POST = handle(async (request: Request) => {
  const body = (await request.json()) as HandleUploadBody;
  const result = await handleUpload({
    body,
    request,
    onBeforeGenerateToken: async () => ({
      allowedContentTypes: ["image/*", "audio/*"],
      maximumSizeInBytes: 200 * 1024 * 1024,
      addRandomSuffix: true,
    }),
  });
  return json(result);
});
