import { writeFile } from "node:fs/promises";
import path from "node:path";
import { ffmpegInput } from "./storage";
import { runFfmpeg, videoEncodeArgs } from "./ffmpeg";
import type { Piece } from "./timeline";

export type Frame = { width: number; height: number; fps: number };

export function frameFor(outputHeight: number, fps = 30): Frame {
  return outputHeight >= 1920 ? { width: 1080, height: 1920, fps } : { width: 720, height: 1280, fps };
}

const cover = (f: Frame) =>
  `scale=${f.width}:${f.height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${f.width}:${f.height},setsar=1,fps=${f.fps}`;

/**
 * Join a shot's generated clip parts (continuations start on the previous part's last
 * frame, so that duplicate frame is dropped) and conform to the output frame.
 */
export async function normalizeShot(partUrls: string[], f: Frame, out: string): Promise<void> {
  const inputs = partUrls.flatMap((u) => ["-i", ffmpegInput(u)]);
  const chains = partUrls.map(
    (_, i) => `[${i}:v]${cover(f)}${i > 0 ? `,trim=start_frame=1,setpts=PTS-STARTPTS` : ""}[v${i}]`,
  );
  const concat = `${partUrls.map((_, i) => `[v${i}]`).join("")}concat=n=${partUrls.length}:v=1:a=0[out]`;
  await runFfmpeg([
    ...inputs,
    "-filter_complex", [...chains, concat].join(";"),
    "-map", "[out]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-an",
    "-movflags", "+faststart",
    out,
  ]);
}

/** Last frame of a clip as PNG — the start image for a continuation clip. */
export async function extractLastFrame(clipUrl: string, out: string): Promise<void> {
  await runFfmpeg(["-sseof", "-0.5", "-i", ffmpegInput(clipUrl), "-update", "1", "-q:v", "2", out]);
}

export async function extractFrame(videoUrl: string, atSec: number, out: string): Promise<void> {
  await runFfmpeg(["-ss", String(atSec), "-i", ffmpegInput(videoUrl), "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", out]);
}

// Hold the last frame if a clip is shorter than the timeline needs (never show black).
const hold = (f: Frame) => `${cover(f)},tpad=stop_mode=clone:stop_duration=60`;

/** Render one timeline piece (a shot body or a transition) to an MP4 with shared encoder settings. */
export async function renderPiece(piece: Piece, clipUrls: string[], f: Frame, out: string): Promise<void> {
  if (piece.kind === "body") {
    const s = piece.mediaStart;
    await runFfmpeg([
      "-i", ffmpegInput(clipUrls[piece.unit]),
      "-vf", `${hold(f)},trim=start_frame=${s}:end_frame=${s + piece.frames},setpts=PTS-STARTPTS`,
      "-frames:v", String(piece.frames),
      ...videoEncodeArgs(f.fps),
      out,
    ]);
    return;
  }
  const a = piece.fromMediaStart;
  const n = piece.frames;
  const dur = (n / f.fps).toFixed(4);
  await runFfmpeg([
    "-i", ffmpegInput(clipUrls[piece.from]),
    "-i", ffmpegInput(clipUrls[piece.to]),
    "-filter_complex",
    [
      `[0:v]${hold(f)},trim=start_frame=${a}:end_frame=${a + n},setpts=PTS-STARTPTS,fps=${f.fps}[a]`,
      `[1:v]${hold(f)},trim=start_frame=0:end_frame=${n},setpts=PTS-STARTPTS,fps=${f.fps}[b]`,
      `[a][b]xfade=transition=${piece.xfade}:duration=${dur}:offset=0[v]`,
    ].join(";"),
    "-map", "[v]",
    "-frames:v", String(n),
    ...videoEncodeArgs(f.fps),
    out,
  ]);
}

export type VoPlacement = { url: string; startSec: number };

/**
 * Build the soundtrack: every scene's VO at its timeline position, optional music bed
 * looped to length, ducked under the voice, faded in/out, loudness-normalised for social.
 */
export async function renderAudio(
  vos: VoPlacement[],
  totalSec: number,
  music: { url: string; volume: number } | null,
  out: string,
): Promise<void> {
  const args: string[] = [];
  const filters: string[] = [];
  const fmt = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
  const total = totalSec.toFixed(3);

  // Silent base so the VO bus always spans the full length.
  args.push("-f", "lavfi", "-t", total, "-i", "anullsrc=r=48000:cl=stereo");
  vos.forEach((v, i) => {
    args.push("-i", ffmpegInput(v.url));
    const ms = Math.max(0, Math.round(v.startSec * 1000));
    filters.push(`[${i + 1}:a]${fmt},adelay=${ms}|${ms}[vo${i}]`);
  });
  const voInputs = ["[0:a]", ...vos.map((_, i) => `[vo${i}]`)];
  filters.push(
    `${voInputs.join("")}amix=inputs=${voInputs.length}:normalize=0:duration=first,atrim=0:${total}[vobus]`,
  );

  if (music) {
    const mi = vos.length + 1;
    args.push("-stream_loop", "-1", "-i", ffmpegInput(music.url));
    const fadeOutStart = Math.max(0, totalSec - 2.5).toFixed(3);
    filters.push(`[vobus]asplit=2[vomain][vokey]`);
    filters.push(
      `[${mi}:a]${fmt},atrim=0:${total},asetpts=PTS-STARTPTS,volume=${music.volume.toFixed(3)},` +
        `afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeOutStart}:d=2.5[mus]`,
    );
    filters.push(`[mus][vokey]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=350:makeup=1[ducked]`);
    filters.push(`[vomain][ducked]amix=inputs=2:normalize=0:duration=first[mix]`);
  } else {
    filters.push(`[vobus]anull[mix]`);
  }
  filters.push(`[mix]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,atrim=0:${total}[aout]`);

  await runFfmpeg([
    ...args,
    "-filter_complex", filters.join(";"),
    "-map", "[aout]",
    "-c:a", "aac", "-b:a", "192k",
    out,
  ]);
}

/** Join rendered pieces without re-encoding. A silent audio track is added because some ad platforms reject video-only files. */
export async function finalizeVideo(pieceUrls: string[], workDir: string, out: string): Promise<void> {
  const list = path.join(workDir, "pieces.txt");
  await writeFile(list, pieceUrls.map((u) => `file '${ffmpegInput(u).replace(/'/g, "'\\''")}'`).join("\n"));
  await runFfmpeg([
    "-f", "concat", "-safe", "0",
    "-protocol_whitelist", "file,http,https,tcp,tls,crypto",
    "-i", list,
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
    "-map", "0:v", "-map", "1:a",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "64k",
    "-shortest",
    "-movflags", "+faststart",
    out,
  ]);
}
