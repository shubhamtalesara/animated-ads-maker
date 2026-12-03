/**
 * Deterministic script parser (no LLM).
 *
 * Understands scripts shaped like:
 *
 *   [SCENE 1 — THE BELT]
 *   VO: "A year in, the belt was tight."
 *   Visual: Medium shot of ...
 *   * Shot 1: He stands in the kitchen ...      <- optional: one image/clip per shot
 *   Transition: crossfade                         <- optional per-scene override
 *
 *   Visual direction                              <- optional global block, applied to every prompt
 *   * Character consistency: ...
 */

export type ParsedShot = {
  /** What this shot shows. For single-shot scenes this is the whole visual. */
  description: string;
};

export type ParsedScene = {
  number: number;
  title: string;
  vo: string;
  /** Full visual text of the scene (context + shots). */
  visual: string;
  /** Visual text that is not part of an individual shot bullet (montage context). */
  context: string;
  shots: ParsedShot[];
  /** Raw transition override written in the script, if any. */
  transition: string | null;
};

export type ParsedScript = {
  scenes: ParsedScene[];
  /** Global "Visual direction" block, applied to every prompt. */
  direction: string;
  warnings: string[];
};

const SCENE_RE =
  /^\s*[#*_]*\s*\[?\s*scene\s*(\d+)\s*(?:[\]\-—–:|.)]+\s*)?(.*?)\s*\]?\s*[*_]*\s*$/i;
const VO_RE = /^\s*[*_]*\s*(?:vo|v\.o\.|voice\s*over|voiceover|narration|narrator)\s*[*_]*\s*[:\-—–]\s*[*_]*\s*(.*)$/i;
const VISUAL_RE = /^\s*[*_]*\s*(?:visuals?|scene\s+visual|image|on\s*screen)\s*[*_]*\s*[:\-—–]\s*[*_]*\s*(.*)$/i;
const TRANSITION_RE = /^\s*[*_]*\s*transition\s*[*_]*\s*[:\-—–]\s*[*_]*\s*(.*)$/i;
const DIRECTION_RE =
  /^\s*[#*_]*\s*(?:global\s+)?(?:visual\s+direction|visual\s+style|style\s+guide|art\s+direction)\s*[*_]*\s*:?\s*(.*)$/i;
const SHOT_BULLET_RE = /^\s*(?:[*\-•]\s*)?shot\s*(\d+)\s*[:\-—–.)]\s*(.*)$/i;
const BULLET_RE = /^\s*[*\-•]\s+(.*)$/;

export function cleanQuotes(s: string): string {
  return s
    .trim()
    .replace(/^["“”'‘’]+/, "")
    .replace(/["“”'‘’]+$/, "")
    .trim();
}

function collapse(lines: string[]): string {
  return lines
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

export function parseScript(input: string): ParsedScript {
  const text = input.replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const scenes: ParsedScene[] = [];
  const warnings: string[] = [];
  const directionLines: string[] = [];

  type Draft = {
    number: number;
    title: string;
    voLines: string[];
    contextLines: string[];
    shots: string[][];
    transition: string | null;
    mode: "none" | "vo" | "visual" | "shot";
  };
  let cur: Draft | null = null;
  let inDirection = false;

  const flush = () => {
    if (!cur) return;
    const vo = cleanQuotes(collapse(cur.voLines).replace(/\n/g, " "));
    const context = collapse(cur.contextLines);
    const shotTexts = cur.shots.map((s) => collapse(s)).filter(Boolean);
    const visualParts = [context, ...shotTexts.map((s, i) => `Shot ${i + 1}: ${s}`)].filter(Boolean);
    const visual = visualParts.join("\n");
    const shots: ParsedShot[] =
      shotTexts.length > 0
        ? shotTexts.map((s) => ({ description: s }))
        : [{ description: context }];
    if (!vo) warnings.push(`Scene ${cur.number} has no VO line.`);
    if (!visual) warnings.push(`Scene ${cur.number} has no Visual description.`);
    scenes.push({
      number: cur.number,
      title: cur.title,
      vo,
      visual,
      context: shotTexts.length > 0 ? context : "",
      shots,
      transition: cur.transition,
    });
    cur = null;
  };

  for (const raw of lines) {
    const line = raw.replace(/\t/g, "  ");
    const sceneMatch = line.match(SCENE_RE);
    if (sceneMatch) {
      flush();
      inDirection = false;
      cur = {
        number: Number(sceneMatch[1]),
        title: cleanQuotes(sceneMatch[2] ?? "").replace(/[\]]+$/, "").trim(),
        voLines: [],
        contextLines: [],
        shots: [],
        transition: null,
        mode: "none",
      };
      continue;
    }

    // A "Visual direction" heading ends the scene list and starts the global block.
    const dirMatch = line.match(DIRECTION_RE);
    if (dirMatch) {
      flush();
      inDirection = true;
      if (dirMatch[1]?.trim()) directionLines.push(dirMatch[1].trim());
      continue;
    }

    if (inDirection) {
      if (line.trim()) directionLines.push(line.trim().replace(/^[*\-•]\s+/, "- "));
      continue;
    }

    if (!cur) continue; // preamble before the first scene is ignored

    const vo = line.match(VO_RE);
    if (vo) {
      cur.mode = "vo";
      cur.voLines.push(vo[1]);
      continue;
    }
    const vis = line.match(VISUAL_RE);
    if (vis) {
      cur.mode = "visual";
      cur.contextLines.push(vis[1]);
      continue;
    }
    const tr = line.match(TRANSITION_RE);
    if (tr) {
      cur.transition = tr[1].trim() || null;
      continue;
    }
    const shot = line.match(SHOT_BULLET_RE);
    if (shot) {
      cur.mode = "shot";
      cur.shots.push([shot[2]]);
      continue;
    }
    if (!line.trim()) continue;

    const bullet = line.match(BULLET_RE);
    if (cur.mode === "shot") {
      if (bullet) {
        // A plain bullet after shot bullets is another shot.
        cur.shots.push([bullet[1]]);
      } else if (cur.shots.length > 0 && /^\s{2,}/.test(raw)) {
        cur.shots[cur.shots.length - 1].push(line);
      } else {
        // Un-indented text after the shot list is scene context (e.g. "Montage transitions are quick").
        cur.mode = "visual";
        cur.contextLines.push(line);
      }
      continue;
    }
    if (cur.mode === "vo") {
      cur.voLines.push(line);
      continue;
    }
    cur.mode = "visual";
    cur.contextLines.push(bullet ? bullet[1] : line);
  }
  flush();

  if (scenes.length === 0) {
    warnings.push(
      'No scenes found. Start each scene with a header like "[SCENE 1 — TITLE]", then "VO:" and "Visual:" lines.',
    );
  }

  return { scenes, direction: collapse(directionLines), warnings };
}
