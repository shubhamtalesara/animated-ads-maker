/** ElevenLabs text-to-speech client. */

const BASE = "https://api.elevenlabs.io";

function key(): string {
  const k = process.env.ELEVENLABS_API_KEY;
  if (!k) throw new Error("ELEVENLABS_API_KEY is not set.");
  return k;
}

export class ElevenLabsError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
  get retryable() {
    return this.status === 429 || this.status >= 500;
  }
}

export type Voice = {
  voice_id: string;
  name: string;
  category?: string;
  description?: string | null;
  preview_url?: string | null;
  labels?: Record<string, string>;
};

export async function listVoices(): Promise<Voice[]> {
  const out: Voice[] = [];
  let token: string | null = null;
  for (let page = 0; page < 10; page++) {
    const u = new URL(`${BASE}/v2/voices`);
    u.searchParams.set("page_size", "100");
    if (token) u.searchParams.set("next_page_token", token);
    const res = await fetch(u, { headers: { "xi-api-key": key() } });
    if (!res.ok) throw new ElevenLabsError(`ElevenLabs voices → ${res.status}: ${await res.text()}`, res.status);
    const j = (await res.json()) as { voices: Voice[]; has_more?: boolean; next_page_token?: string | null };
    for (const v of j.voices) {
      out.push({
        voice_id: v.voice_id,
        name: v.name,
        category: v.category,
        description: v.description ?? null,
        preview_url: v.preview_url ?? null,
        labels: v.labels,
      });
    }
    if (!j.has_more || !j.next_page_token) break;
    token = j.next_page_token;
  }
  return out;
}

export type TtsModel = { model_id: string; name: string; can_do_text_to_speech?: boolean };

export async function listModels(): Promise<TtsModel[]> {
  const res = await fetch(`${BASE}/v1/models`, { headers: { "xi-api-key": key() } });
  if (!res.ok) throw new ElevenLabsError(`ElevenLabs models → ${res.status}: ${await res.text()}`, res.status);
  const models = (await res.json()) as TtsModel[];
  return models.filter((m) => m.can_do_text_to_speech !== false && !/sts/.test(m.model_id));
}

export type TtsOptions = {
  voiceId: string;
  modelId: string;
  text: string;
  stability: number;
  similarity: number;
  style: number;
  speed: number;
  previousText?: string;
  nextText?: string;
};

/** Returns MP3 bytes (44.1 kHz, 128 kbps). */
export async function textToSpeech(o: TtsOptions): Promise<Buffer> {
  const u = `${BASE}/v1/text-to-speech/${encodeURIComponent(o.voiceId)}?output_format=mp3_44100_128`;
  const body: Record<string, unknown> = {
    text: o.text,
    model_id: o.modelId,
    voice_settings: {
      stability: o.stability,
      similarity_boost: o.similarity,
      style: o.style,
      use_speaker_boost: true,
      speed: o.speed,
    },
  };
  // Context stitching keeps intonation natural across scene-by-scene generation.
  // (Not supported by every model; we retry without it if rejected.)
  if (o.previousText) body.previous_text = o.previousText;
  if (o.nextText) body.next_text = o.nextText;

  let res = await fetch(u, {
    method: "POST",
    headers: { "xi-api-key": key(), "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify(body),
  });
  if (res.status === 400 && (body.previous_text || body.next_text)) {
    delete body.previous_text;
    delete body.next_text;
    res = await fetch(u, {
      method: "POST",
      headers: { "xi-api-key": key(), "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify(body),
    });
  }
  if (!res.ok) throw new ElevenLabsError(`ElevenLabs TTS → ${res.status}: ${(await res.text()).slice(0, 500)}`, res.status);
  return Buffer.from(await res.arrayBuffer());
}

export async function subscriptionTier(): Promise<{ tier: string; used: number; limit: number } | null> {
  const res = await fetch(`${BASE}/v1/user/subscription`, { headers: { "xi-api-key": key() } });
  if (!res.ok) return null;
  const j = (await res.json()) as { tier?: string; character_count?: number; character_limit?: number };
  return { tier: j.tier ?? "unknown", used: j.character_count ?? 0, limit: j.character_limit ?? 0 };
}
