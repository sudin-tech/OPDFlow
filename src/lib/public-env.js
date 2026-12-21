import { z } from 'zod';

const publicEnvSchema = z.object({
  VITE_SUPABASE_URL: z.string().url(),
  VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});

/**
 * Read browser-safe configuration. Only VITE_* values are exposed by Vite, and
 * only these two keys are returned. Server secrets are never imported here.
 */
export function readPublicEnv(raw) {
  const parsed = publicEnvSchema.safeParse({
    VITE_SUPABASE_URL: raw?.VITE_SUPABASE_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: raw?.VITE_SUPABASE_PUBLISHABLE_KEY,
  });
  if (!parsed.success) {
    throw new Error('Missing browser configuration for Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY).');
  }
  return Object.freeze(parsed.data);
}

let cached = null;

export function getPublicEnv() {
  if (!cached) {
    cached = readPublicEnv(import.meta.env);
  }
  return cached;
}
