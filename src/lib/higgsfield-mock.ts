import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { runFfmpeg } from "./ffmpeg";
import { LOCAL_ROOT, ffmpegInput } from "./storage";

/**
 * Dev-only stand-in for Higgsfield (HF_MOCK=1): produces placeholder stills and
 * slow-zoom clips locally so the whole pipeline can be exercised without credits.
 */
const DIR = path.join(LOCAL_ROOT, "mock");

export async function mockSubmit(endpoint: string, input: Record<string, unknown>, key: string) {
  await mkdir(DIR, { recursive: true });
  const id = `mock-${key.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 80)}`;
  await writeFile(path.join(DIR, `${id}.json`), JSON.stringify({ endpoint, input }));
  return { status: "queued" as const, request_id: id };
}

export async function mockStatus(id: string) {
  const meta = JSON.parse(await readFile(path.join(DIR, `${id}.json`), "utf8")) as {
    endpoint: string;
    input: Record<string, unknown>;
  };
  const isVideo = /video/.test(meta.endpoint);
  const out = path.join(DIR, `${id}.${isVideo ? "mp4" : "png"}`);
  const hue = [...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  try {
    await readFile(out);
  } catch {
    if (isVideo) {
      const d = Number(meta.input.duration ?? 5);
      await runFfmpeg([
        "-loop", "1", "-i", ffmpegInput(String(meta.input.image_url)),
        "-vf", `scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,zoompan=z='min(zoom+0.0015,1.3)':d=${d * 24}:s=720x1280:fps=24`,
        "-t", String(d), "-pix_fmt", "yuv420p", out,
      ]);
    } else {
      await runFfmpeg([
        "-f", "lavfi", "-i", `testsrc2=s=576x1024:d=1,hue=h=${hue}`,
        "-frames:v", "1", out,
      ]);
    }
  }
  const url = `/api/files/mock/${path.basename(out)}`;
  return isVideo
    ? { status: "completed" as const, request_id: id, video: { url } }
    : { status: "completed" as const, request_id: id, images: [{ url }] };
}
