import type { Asset } from "./db";
import { detectTransition } from "./transitions";

/** Drop editing-only clauses ("dissolves between scenes", "quick cuts") — they mean nothing to an image model. */
export function visualStyle(style: string): string {
  return style
    .split(/(?<=[.;,\n])/)
    .filter((clause) => !(detectTransition(clause) || /\btransitions?\b|between scenes|between shots/i.test(clause)))
    .join("")
    .replace(/[\s,;]+$/, "")
    .trim();
}

/**
 * Prompt assembly (no LLM): the script's own words, plus the global
 * "Visual direction" block and the style box, plus a legend for reference images.
 */

export function wordsOf(s: string): string[] {
  return s
    .split(/[,;\n]/)
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w.length >= 2);
}

function mentions(text: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}(s|es)?([^a-z0-9]|$)`, "i").test(text);
}

/**
 * Which reference images go with a shot: those marked "always", plus those whose
 * label or keywords appear in the shot/scene text (e.g. keyword "Rex" → the dog sheet).
 */
export function selectRefs(text: string, assets: Asset[], max: number): Asset[] {
  const imageAssets = assets.filter((a) => a.kind !== "music");
  const picked = imageAssets.filter((a) => {
    if (a.always) return true;
    const terms = [...wordsOf(a.keywords), ...(a.label ? [a.label.toLowerCase()] : [])];
    return terms.some((t) => mentions(text, t));
  });
  // Products first (packaging accuracy matters most), then characters, then the rest.
  const rank = (a: Asset) => (a.kind === "product" ? 0 : a.kind === "character" ? 1 : 2);
  return picked.sort((a, b) => rank(a) - rank(b)).slice(0, max);
}

function refLegend(refs: Asset[]): string {
  if (!refs.length) return "";
  const lines = refs.map((r, i) => {
    const what =
      r.kind === "product"
        ? `the product${r.label ? ` "${r.label}"` : ""} — reproduce its packaging, label, colors, typography and shape exactly`
        : r.kind === "character"
          ? `the character${r.label ? ` "${r.label}"` : ""} — keep face, body, proportions and design identical`
          : `a style/look reference${r.label ? ` ("${r.label}")` : ""}`;
    return `Reference image ${i + 1}: ${what}.`;
  });
  return lines.join("\n");
}

export function buildImagePrompt(o: {
  description: string;
  sceneContext: string;
  sceneTitle: string;
  direction: string;
  style: string;
  refs: Asset[];
}): string {
  const parts = [
    `Create one vertical 9:16 cinematic frame — the opening frame of this shot, which will later be animated.`,
    `Shot: ${o.description.trim()}`,
    o.sceneContext.trim() ? `Scene context: ${o.sceneContext.trim()}` : "",
    o.direction.trim() ? `Visual direction (apply consistently):\n${o.direction.trim()}` : "",
    visualStyle(o.style) ? `Overall video style: ${visualStyle(o.style)}` : "",
    refLegend(o.refs),
    `No text, captions, subtitles, watermarks or logos unless they are part of the product packaging. Full-bleed vertical composition with the subject well framed for a phone screen.`,
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** Video prompts are kept short (Kling truncates at 2,500 chars): action + camera first. */
export function buildVideoPrompt(o: { description: string; sceneContext: string; direction: string; style: string }, maxChars: number): string {
  const condensedDirection = o.direction
    .split("\n")
    .map((l) => l.replace(/^[-*•]\s*/, "").trim())
    .filter((l) => /animation|style|camera|color|look|lighting|motion/i.test(l))
    .join(" ");
  const parts = [
    o.description.trim(),
    o.sceneContext.trim(),
    condensedDirection,
    visualStyle(o.style),
    "Smooth, natural motion. Keep characters and product consistent with the first frame. No text or captions.",
  ].filter(Boolean);
  let out = parts.join("\n\n");
  if (out.length > maxChars) out = out.slice(0, maxChars - 1).replace(/\s+\S*$/, "") + "…";
  return out;
}
