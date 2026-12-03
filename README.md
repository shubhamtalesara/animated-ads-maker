# Ad Studio: script to finished 9:16 animated ad

You paste a script with visual direction. The app then:

1. **Parses** it deterministically (no LLM): `[SCENE N — TITLE]`, `VO:`, `Visual:`, optional `* Shot 1:` montage bullets, optional `Transition:` lines, and a trailing **Visual direction** block that is applied to every shot.
2. **Generates the stills** with Higgsfield (N variants per shot, 9:16). Your character sheets and product packaging go in as reference images.
3. **Generates the voiceover** with ElevenLabs, one take per scene, with neighbouring lines as context so the delivery flows.
4. **Review:** you pick the best still per shot, edit prompts, and regenerate single shots or single VO lines.
5. **Animates** each approved still with Higgsfield image-to-video. Clip length follows the VO. Shots longer than the model's maximum are extended by animating again from the last frame.
6. **Edits**: a frame-accurate timeline, transitions (dissolve, whip pan, dip to black, and others), the VO placed per scene, music looped and ducked under the voice, and loudness normalised to -14 LUFS.
7. **Delivers** the MP4 to the dashboard, with a preview and a download link.

## How the pieces fit

| Part | Where |
| --- | --- |
| Script parser | `src/lib/parser.ts` |
| Transition keywords ("whip pans between scenes…") | `src/lib/transitions.ts` |
| Higgsfield models and request bodies | `src/lib/models.ts`, `src/lib/higgsfield.ts` |
| Prompt assembly and reference matching | `src/lib/prompts.ts` |
| Timeline maths (frames, transitions) | `src/lib/timeline.ts`, `src/lib/plan.ts` |
| FFmpeg rendering | `src/lib/render.ts` |
| Durable pipeline (Vercel Workflow SDK) | `src/workflows/pipeline.ts`, `src/workflows/steps.ts` |
| Dashboard / review UI | `src/app/**` |

**Why the render is split into pieces:** a 10-minute 1080×1920 video can't be encoded in one serverless call. Every shot body and every transition is encoded as its own small, parallel step. All pieces share identical encoder settings, so they are joined at the end with a stream copy (no re-encode) and the soundtrack is muxed in.

**Durability:** each stage is a [Workflow SDK](https://workflow-sdk.dev) workflow. Steps retry on failure, polling Higgsfield uses `sleep` (no compute while waiting), and Higgsfield requests carry idempotency keys, so a retry never double-charges. Generated files are copied into your own storage right away, because Higgsfield deletes outputs after 7 days.

## Deploy on Vercel

1. Import this repo in Vercel.
2. **Storage** tab: add **Neon Postgres** (sets `DATABASE_URL`) and a **Blob** store (sets `BLOB_READ_WRITE_TOKEN`).
3. **Environment variables:** `HF_API_KEY`, `ELEVENLABS_API_KEY`, `APP_PASSWORD`, `AUTH_SECRET`.
4. Deploy. Tables are created automatically on first request.

Vercel **Pro** is recommended for long ads, because it allows longer function durations for the final assembly. Workflows run on Vercel's managed queue with no extra setup.

## Run locally

```bash
cp .env.example .env.local   # fill in keys + a local DATABASE_URL
npm install
npm run dev
```

Without a Blob token, files are stored in `.data/files`. Set `HF_MOCK=1` to test the whole flow without spending Higgsfield credits.

```bash
npm test          # parser, timeline, transitions, reference matching
npm run typecheck
```

## Writing scripts

```
[SCENE 9 — FOLLOWING THE RULES]
VO: "So I did everything he said."
Visual: A cinematic montage of the veteran trying to follow a healthier routine.
* Shot 1: He pours the remaining beer down the sink…
* Shot 2: He opens the refrigerator…
Transition: whip pan            ← optional, otherwise the project default
```

- `Cut to …` at the start of a visual forces a hard cut. `Transition into …` gives a dissolve.
- The **Video style** box is added to every prompt. Transition words in it ("slow dissolves between scenes, quick cuts in montages") set the defaults.
- **Reference images:** give each one a name and keywords, e.g. a dog sheet named `Rex` with keywords `dog, german shepherd`. It is sent with every shot that mentions them. Tick *every shot* for packaging.

## Accounts

- **Higgsfield:** the API uses its own prepaid balance at console.higgsfield.ai, separate from the web app subscription. Kling 3.0 Standard costs about $0.07 per second of video. The review screen shows an estimate before you approve.
- **ElevenLabs:** free plans can only use *premade* voices via the API, and get 10k characters a month. Library voices need a paid plan.
- **Music:** upload public-domain *recordings* (e.g. from Musopen) to Library → Music. The compositions are public domain, but most recordings are not.
