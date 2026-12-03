/**
 * Higgsfield model registry. Endpoints and parameters are taken from
 * https://docs.higgsfield.ai (Model API Reference). Each entry knows how to
 * turn our generic request into that model's exact JSON body.
 */

export type ImageModelId = "ms-flare" | "ms-sunburst" | "grok-image-2";
export type VideoModelId =
  | "kling-3-std"
  | "kling-3-pro"
  | "kling-2-6-pro"
  | "seedance-2-5"
  | "wan-3";

export type ImageModel = {
  id: ImageModelId;
  label: string;
  endpoint: string;
  maxRefs: number;
  qualities: string[];
  defaultQuality: string;
  resolutions: string[];
  defaultResolution: string;
  build: (p: { prompt: string; imageUrls: string[]; quality: string; resolution: string }) => Record<string, unknown>;
};

export type VideoModel = {
  id: VideoModelId;
  label: string;
  endpoint: string;
  /** Allowed integer clip durations in seconds, ascending. */
  durations: number[];
  maxPromptChars: number;
  resolutions: string[];
  defaultResolution: string;
  supportsEndFrame: boolean;
  build: (p: {
    prompt: string;
    imageUrl: string;
    duration: number;
    resolution: string;
  }) => Record<string, unknown>;
};

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

export const IMAGE_MODELS: Record<ImageModelId, ImageModel> = {
  "ms-flare": {
    id: "ms-flare",
    label: "Marketing Studio Image 2.5 Flare (up to 16 refs, best for product accuracy)",
    endpoint: "marketing-studio/image/flare",
    maxRefs: 16,
    qualities: ["low", "medium", "high", "xhigh", "max"],
    defaultQuality: "high",
    resolutions: ["1k", "2k", "4k"],
    defaultResolution: "2k",
    build: ({ prompt, imageUrls, quality, resolution }) => ({
      prompt: prompt.slice(0, 5000),
      aspect_ratio: "9:16",
      resolution,
      quality,
      enhance_prompt: false,
      ...(imageUrls.length ? { image_urls: imageUrls.slice(0, 16) } : {}),
    }),
  },
  "ms-sunburst": {
    id: "ms-sunburst",
    label: "Marketing Studio Image 2.5 Sunburst (up to 16 refs)",
    endpoint: "marketing-studio/image/sunburst",
    maxRefs: 16,
    qualities: ["low", "medium", "high", "xhigh", "max"],
    defaultQuality: "high",
    resolutions: ["1k", "2k", "4k"],
    defaultResolution: "2k",
    build: ({ prompt, imageUrls, quality, resolution }) => ({
      prompt: prompt.slice(0, 5000),
      aspect_ratio: "9:16",
      resolution,
      quality,
      enhance_prompt: false,
      ...(imageUrls.length ? { image_urls: imageUrls.slice(0, 16) } : {}),
    }),
  },
  "grok-image-2": {
    id: "grok-image-2",
    label: "Grok Image 2.0 (up to 10 refs)",
    endpoint: "xai/grok-imagine-image-2.0",
    maxRefs: 10,
    qualities: ["low", "medium"],
    defaultQuality: "medium",
    resolutions: ["1k", "2k"],
    defaultResolution: "2k",
    build: ({ prompt, imageUrls, quality, resolution }) => ({
      prompt,
      aspect_ratio: "9:16",
      resolution,
      quality,
      ...(imageUrls.length ? { image_urls: imageUrls.slice(0, 10) } : {}),
    }),
  },
};

export const VIDEO_MODELS: Record<VideoModelId, VideoModel> = {
  "kling-3-std": {
    id: "kling-3-std",
    label: "Kling 3.0 Standard (3–15s, ~$0.07/s)",
    endpoint: "kling-video/v3.0/std/image-to-video",
    durations: range(3, 15),
    maxPromptChars: 2500,
    resolutions: ["default"],
    defaultResolution: "default",
    supportsEndFrame: true,
    build: ({ prompt, imageUrl, duration }) => ({
      prompt: prompt.slice(0, 2500),
      image_url: imageUrl,
      duration,
      sound: "off",
    }),
  },
  "kling-3-pro": {
    id: "kling-3-pro",
    label: "Kling 3.0 Pro (3–15s, higher quality)",
    endpoint: "kling-video/v3.0/pro/image-to-video",
    durations: range(3, 15),
    maxPromptChars: 2500,
    resolutions: ["default"],
    defaultResolution: "default",
    supportsEndFrame: true,
    build: ({ prompt, imageUrl, duration }) => ({
      prompt: prompt.slice(0, 2500),
      image_url: imageUrl,
      duration,
      sound: "off",
    }),
  },
  "kling-2-6-pro": {
    id: "kling-2-6-pro",
    label: "Kling 2.6 Pro (5 or 10s)",
    endpoint: "kling-video/v2.6/pro/image-to-video",
    durations: [5, 10],
    maxPromptChars: 2500,
    resolutions: ["default"],
    defaultResolution: "default",
    supportsEndFrame: false,
    build: ({ prompt, imageUrl, duration }) => ({
      prompt: prompt.slice(0, 2500),
      image_url: imageUrl,
      duration,
      aspect_ratio: "9:16",
      sound: "off",
    }),
  },
  "seedance-2-5": {
    id: "seedance-2-5",
    label: "Seedance 2.5 (4–30s)",
    endpoint: "bytedance/seedance-2.5/image-to-video",
    durations: range(4, 30),
    maxPromptChars: 4000,
    resolutions: ["480p", "720p", "1080p"],
    defaultResolution: "1080p",
    supportsEndFrame: true,
    build: ({ prompt, imageUrl, duration, resolution }) => ({
      prompt: prompt.slice(0, 4000),
      image_url: imageUrl,
      duration,
      resolution,
      generate_audio: false,
    }),
  },
  "wan-3": {
    id: "wan-3",
    label: "Wan 3.0 (2–30s)",
    endpoint: "alibaba/wan-3.0/image-to-video",
    durations: range(2, 30),
    maxPromptChars: 4000,
    resolutions: ["480p", "720p", "1080p"],
    defaultResolution: "1080p",
    supportsEndFrame: true,
    build: ({ prompt, imageUrl, duration, resolution }) => ({
      prompt: prompt.slice(0, 4000),
      image_url: imageUrl,
      duration,
      resolution,
      aspect_ratio: "9:16",
      generate_audio: false,
    }),
  },
};

export const DEFAULT_IMAGE_MODEL: ImageModelId = "ms-flare";
export const DEFAULT_VIDEO_MODEL: VideoModelId = "kling-3-std";

/**
 * Split a needed clip length into model-legal durations.
 * Returns e.g. [15, 7] for 21.3s on Kling 3 (3–15s).
 */
export function planClipDurations(needed: number, durations: number[]): number[] {
  const min = durations[0];
  const max = durations[durations.length - 1];
  const fit = (x: number) => durations.find((d) => d >= x - 1e-6) ?? max;
  if (needed <= max) return [fit(Math.max(needed, min))];
  const parts: number[] = [];
  let remaining = needed;
  while (remaining > max) {
    parts.push(max);
    remaining -= max;
  }
  if (remaining > 0.05) parts.push(fit(Math.max(remaining, min)));
  return parts;
}
