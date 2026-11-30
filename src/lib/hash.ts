// Small wrappers around bcrypt for hashing secrets like OTP codes and refresh tokens.

import bcrypt from 'bcryptjs';

// 10 rounds is cheap enough on the CPU for hashing OTPs and refresh tokens at scale.
const ROUNDS = 10;

/** Hashes a plain value. */
export const hash = (plain: string) => bcrypt.hash(plain, ROUNDS);
/** Checks a plain value against a stored hash. */
export const verifyHash = (plain: string, hashed: string) => bcrypt.compare(plain, hashed);
