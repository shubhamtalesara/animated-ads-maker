import { TRANSITIONS, type TransitionKind } from "./transitions";

/**
 * Timeline maths, all in whole frames so concatenated pieces line up exactly.
 *
 * Every shot is a "unit" with a timeline length. Between consecutive units there is
 * a transition of D frames (0 = hard cut), centred on the boundary. The video is
 * rendered as independent pieces that are later joined without re-encoding:
 *
 *   body(0) · trans(0→1) · body(1) · trans(1→2) · … · body(n-1)
 *
 * Unit i's media (its clip) starts playing at timeline frame start[i]. Unit i+1's clip
 * starts at the beginning of the transition window, so its first D frames are the
 * incoming half of the transition.
 */

export const FPS = 30;

export type UnitInput = {
  shotId: string;
  /** Timeline length in seconds. */
  duration: number;
  /** Transition from this unit into the next one (ignored for the last unit). */
  transitionOut: TransitionKind;
};

export type Piece =
  | { kind: "body"; unit: number; mediaStart: number; frames: number }
  | {
      kind: "transition";
      from: number;
      to: number;
      xfade: string;
      fromMediaStart: number;
      frames: number;
    };

export type Timeline = {
  fps: number;
  totalFrames: number;
  /** Frame where each unit's clip time 0 sits on the timeline. */
  mediaStart: number[];
  /** Timeline frame where each unit ends (its boundary with the next unit). */
  boundary: number[];
  /** Clip length (seconds) each unit needs so every piece has real frames. */
  needed: number[];
  pieces: Piece[];
};

export function buildTimeline(units: UnitInput[], fps = FPS): Timeline {
  const n = units.length;
  const boundary: number[] = [];
  let acc = 0;
  for (const u of units) {
    acc += Math.max(1, Math.round(u.duration * fps));
    boundary.push(acc);
  }
  const unitFrames = units.map((_, i) => boundary[i] - (i ? boundary[i - 1] : 0));

  // Transition lengths (even frame counts), capped so each unit keeps a body of ≥ 1/3 of its length.
  const trans: number[] = units.map((u, i) => {
    if (i === n - 1) return 0;
    const t = TRANSITIONS[u.transitionOut];
    if (!t?.xfade || t.duration <= 0) return 0;
    let d = Math.round((t.duration * fps) / 2) * 2;
    const cap = Math.floor(Math.min(unitFrames[i], unitFrames[i + 1]) / 3 / 2) * 2;
    d = Math.min(d, cap);
    return d >= 2 ? d : 0;
  });

  const mediaStart: number[] = [0];
  for (let i = 0; i < n - 1; i++) mediaStart.push(boundary[i] - trans[i] / 2);

  const pieces: Piece[] = [];
  const needed: number[] = [];
  for (let i = 0; i < n; i++) {
    const inD = i > 0 ? trans[i - 1] : 0;
    const outD = trans[i];
    const bodyStartTl = mediaStart[i] + inD; // = boundary[i-1] + inD/2 for i>0
    const bodyEndTl = boundary[i] - outD / 2;
    pieces.push({ kind: "body", unit: i, mediaStart: inD, frames: bodyEndTl - bodyStartTl });
    if (outD > 0) {
      pieces.push({
        kind: "transition",
        from: i,
        to: i + 1,
        xfade: TRANSITIONS[units[i].transitionOut].xfade!,
        fromMediaStart: bodyEndTl - mediaStart[i],
        frames: outD,
      });
    }
    needed.push((boundary[i] + outD / 2 - mediaStart[i]) / fps);
  }

  return { fps, totalFrames: boundary[n - 1] ?? 0, mediaStart, boundary, needed, pieces };
}
