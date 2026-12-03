import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";

export function ffmpegPath(): string {
  const p = process.env.FFMPEG_PATH || (ffmpegStatic as unknown as string | null);
  if (!p) throw new Error("ffmpeg binary not found (ffmpeg-static).");
  return p;
}

export async function runFfmpeg(args: string[], opts: { timeoutMs?: number } = {}): Promise<string> {
  const full = ["-hide_banner", "-nostdin", "-y", ...args];
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), full, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });
    const timer = opts.timeoutMs ? setTimeout(() => proc.kill("SIGKILL"), opts.timeoutMs) : null;
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve(stderr);
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-2500)}\nargs: ${full.join(" ").slice(0, 1500)}`));
    });
  });
}

/** Media duration in seconds (decodes the file, so it is exact even for VBR MP3). */
export async function probeDuration(input: string): Promise<number> {
  const err = await runFfmpeg(["-i", input, "-f", "null", "-"]);
  const times = [...err.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  const last = times[times.length - 1];
  if (last) return Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
  const m = err.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  throw new Error("Could not determine media duration");
}

export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "ads-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Shared encoder settings: every piece must match exactly so they can be joined with stream copy. */
export function videoEncodeArgs(fps: number): string[] {
  return [
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "20",
    "-maxrate", "6M",
    "-bufsize", "12M",
    "-pix_fmt", "yuv420p",
    "-profile:v", "high",
    "-level", "4.2",
    "-r", String(fps),
    "-g", String(fps * 2),
    "-video_track_timescale", String(fps * 512),
    "-an",
  ];
}
