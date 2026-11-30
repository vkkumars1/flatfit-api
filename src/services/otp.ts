// Phone OTP (one-time code) logic: create, send and check codes.

import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { hash, verifyHash } from '../lib/hash.js';
import { logger } from '../lib/logger.js';
import { BadRequest, TooMany } from '../lib/errors.js';

// A code is valid for 5 minutes and allows 5 wrong tries.
const TTL_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

// Makes a random 6-digit code.
function generate6(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

// A small interface so we can swap the console provider for a real SMS provider later.
interface OtpProvider {
  send(phone: string, code: string): Promise<void>;
}
// For now the code is only printed to the log, and only outside production.
const ConsoleProvider: OtpProvider = {
  async send(phone, code) {
    if (env.NODE_ENV !== 'production') logger.info({ phone, code }, 'DEV OTP');
  },
};
const provider: OtpProvider = ConsoleProvider;

/**
 * Creates a new OTP for a phone, saves only its hash, and sends it.
 * In demo mode the demo phone always gets the fixed demo code.
 */
export async function sendOtp(phone: string): Promise<{ resendInSeconds: number }> {
  const code = env.DEMO_MODE && phone === env.DEMO_PHONE ? env.DEMO_OTP : generate6();
  const codeHash = await hash(code);
  const expiresAt = new Date(Date.now() + TTL_MS);
  await prisma.otpCode.create({ data: { phone, codeHash, expiresAt } });
  await provider.send(phone, code);
  return { resendInSeconds: 30 };
}

/**
 * Checks a code against the latest unused OTP for this phone.
 * Wrong tries are counted, and the code locks after 5 of them. A used code cannot be used again.
 */
export async function verifyOtp(phone: string, otp: string): Promise<boolean> {
  const row = await prisma.otpCode.findFirst({
    where: { phone, usedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!row) throw BadRequest('No OTP requested');
  if (row.expiresAt.getTime() < Date.now()) throw BadRequest('OTP expired');
  if (row.attempts >= MAX_ATTEMPTS) throw TooMany('OTP locked, request a new one');

  // Demo override: in DEMO_MODE, the demo phone with DEMO_OTP always passes.
  if (env.DEMO_MODE && phone === env.DEMO_PHONE && otp === env.DEMO_OTP) {
    await prisma.otpCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    return true;
  }
  const ok = await verifyHash(otp, row.codeHash);
  if (!ok) {
    await prisma.otpCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    throw BadRequest('Invalid OTP');
  }
  await prisma.otpCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  return true;
}
