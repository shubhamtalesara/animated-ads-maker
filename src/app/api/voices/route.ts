import { handle, json } from "@/lib/api";
import { listModels, listVoices, subscriptionTier } from "@/lib/elevenlabs";

export const GET = handle(async () => {
  const [voices, models, plan] = await Promise.all([listVoices(), listModels(), subscriptionTier().catch(() => null)]);
  // Premade voices first: they work on every plan. Library ("professional") voices need a paid plan via the API.
  voices.sort((a, b) => Number(b.category === "premade") - Number(a.category === "premade") || a.name.localeCompare(b.name));
  return json({ voices, models, plan });
});
