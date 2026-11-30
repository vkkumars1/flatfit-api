// Supabase client used for photo uploads to storage, plus the upload rules.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

// The service-role key is only used on the backend, so it never reaches the browser.
let client: SupabaseClient | null = null;
/** Returns the Supabase client, creating it on first use. Throws if Supabase is not configured. */
export function supabase(): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase not configured');
  }
  if (!client) {
    client = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
  }
  return client;
}

/** Image types we accept for uploads. */
export const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
/** Largest upload we accept: 5 MB. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
