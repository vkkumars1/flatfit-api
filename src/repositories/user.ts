// Shared database query for loading a full user record.

import { prisma } from '../lib/prisma.js';

/** Loads a user with their profile, lifestyle, deal-breakers and verifications. */
export function getUserFull(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true, lifestyle: true, dealBreakers: true, verifications: true },
  });
}
