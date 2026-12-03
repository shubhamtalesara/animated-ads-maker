/**
 * Transition vocabulary (no LLM): keyword rules map the words you use in the
 * "video style" box, in a scene's "Transition:" line, or in the visual text
 * ("Cut to…", "Transition into a flashback…") to FFmpeg xfade transitions.
 */

export type TransitionKind =
  | "cut"
  | "crossfade"
  | "dissolve"
  | "fadeblack"
  | "fadewhite"
  | "whip"
  | "slide"
  | "wipe"
  | "zoom"
  | "circle"
  | "pixelize"
  | "blur"
  | "smooth";

export const TRANSITIONS: Record<TransitionKind, { label: string; xfade: string | null; duration: number }> = {
  cut: { label: "Hard cut", xfade: null, duration: 0 },
  crossfade: { label: "Crossfade", xfade: "fade", duration: 0.6 },
  dissolve: { label: "Film dissolve", xfade: "dissolve", duration: 0.8 },
  fadeblack: { label: "Dip to black", xfade: "fadeblack", duration: 0.8 },
  fadewhite: { label: "Flash to white", xfade: "fadewhite", duration: 0.5 },
  whip: { label: "Whip pan", xfade: "hlwind", duration: 0.35 },
  slide: { label: "Slide", xfade: "slideleft", duration: 0.45 },
  wipe: { label: "Wipe", xfade: "wipeleft", duration: 0.5 },
  zoom: { label: "Zoom in", xfade: "zoomin", duration: 0.5 },
  circle: { label: "Circle reveal", xfade: "circleopen", duration: 0.6 },
  pixelize: { label: "Glitch / pixelize", xfade: "pixelize", duration: 0.4 },
  blur: { label: "Blur", xfade: "hblur", duration: 0.5 },
  smooth: { label: "Smooth push", xfade: "smoothleft", duration: 0.5 },
};

export const TRANSITION_KINDS = Object.keys(TRANSITIONS) as TransitionKind[];

// Order matters: more specific phrases first.
const RULES: [RegExp, TransitionKind][] = [
  [/\b(hard|jump|smash|straight|quick|fast)[\s-]*cuts?\b|\bcut to\b|\bno transitions?\b|\bmatch[\s-]*cut\b/i, "cut"],
  [/\b(fade|dip)s?\s+(to|through|into)\s+black\b|\bfade[\s-]*out\b|\bblack\s+fade\b/i, "fadeblack"],
  [/\b(fade|flash|dip)(es)?\s+(to|through|into)\s+white\b|\bwhite\s+flash\b|\bflash\b/i, "fadewhite"],
  [/\bwhip(\s*pans?)?\b|\bswish\b/i, "whip"],
  [/\bglitch|pixel/i, "pixelize"],
  [/\bzoom/i, "zoom"],
  [/\bslid(e|es|ing)\b|\bpush(es)?\b/i, "slide"],
  [/\bwipes?\b/i, "wipe"],
  [/\bcircle|iris\b/i, "circle"],
  [/\bblur/i, "blur"],
  [/\bdissolves?\b|\btransition(s)? into\b|\bflashback\b|\bdreamy\b/i, "dissolve"],
  [/\bcross[\s-]*fades?\b|\bfades?\b|\bsoft transitions?\b|\bsmooth transitions?\b/i, "crossfade"],
  [/\bcuts?\b/i, "cut"],
];

export function detectTransition(text: string | null | undefined): TransitionKind | null {
  if (!text) return null;
  for (const [re, kind] of RULES) if (re.test(text)) return kind;
  return null;
}

/**
 * Pick defaults from the free-text style box, e.g.
 * "fast-paced, whip pans between scenes, hard cuts inside montages".
 */
export function defaultsFromStyle(style: string): { scene: TransitionKind; shot: TransitionKind } {
  const scene =
    detectTransition(style.match(/[^.,;\n]*between scenes[^.,;\n]*/i)?.[0]) ??
    detectTransition(style) ??
    "crossfade";
  const shot =
    detectTransition(style.match(/[^.,;\n]*(montage|between shots|within scenes?)[^.,;\n]*/i)?.[0]) ??
    "cut";
  return { scene, shot };
}

/**
 * Transition INTO a scene, from (in priority): the scene's explicit "Transition:" line,
 * an opening cue in its visual text ("Cut to…", "Transition into…"), else the project default.
 */
export function sceneTransition(
  explicit: string | null,
  visual: string,
  fallback: TransitionKind,
): TransitionKind {
  if (explicit) {
    const k = (TRANSITION_KINDS as string[]).includes(explicit) ? (explicit as TransitionKind) : detectTransition(explicit);
    if (k) return k;
  }
  const opening = visual.split(/(?<=[.!?])\s/)[0] ?? "";
  if (/^\s*(cut to|smash cut|hard cut)\b/i.test(opening)) return "cut";
  const k = /^\s*(transition|dissolve|fade|whip|flash|match)/i.test(opening) ? detectTransition(opening) : null;
  return k ?? fallback;
}
