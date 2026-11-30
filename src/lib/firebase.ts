// Sets up the Firebase Admin SDK, which we use to check phone login tokens.
// Firebase is optional. Without it, local dev uses the demo login instead.

import { initializeApp, cert, getApps, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { env } from '../config/env.js';

// The Firebase Admin SDK only starts when all three credentials are set.
// This keeps local dev (with no Firebase credentials) working through the DEMO_MODE fallback.
let app: App | null = null;

/** Returns the Firebase app, creating it the first time. Returns null when Firebase is not configured. */
export function getFirebaseAdmin(): App | null {
  if (app) return app;
  if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
    return null;
  }
  // Dev watch mode can reload this module, so we reuse an app that already exists.
  const existing = getApps();
  if (existing.length > 0) {
    app = existing[0] ?? null;
    return app;
  }
  app = initializeApp({
    credential: cert({
      projectId: env.FIREBASE_PROJECT_ID,
      clientEmail: env.FIREBASE_CLIENT_EMAIL,
      // Render stores the newlines in the key as "\n" text, so we turn them back into real newlines first.
      privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
  });
  return app;
}

/** Returns the Firebase Auth client, or null when Firebase is not configured. */
export function getFirebaseAuth(): Auth | null {
  const a = getFirebaseAdmin();
  return a ? getAuth(a) : null;
}

/** True when all three Firebase credentials are present. */
export function isFirebaseConfigured(): boolean {
  return Boolean(env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY);
}
