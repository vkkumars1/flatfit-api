// Unit tests for logout in the auth service. Prisma, hashing and JWT are mocked, so
// these tests only check which database calls logout makes.
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Shared mock functions. vi.hoisted makes them exist before the vi.mock calls below run.
const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
  verifyHash: vi.fn(),
  verifyRefresh: vi.fn(),
}));

// Replace the real modules with the mocks above.
vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    refreshToken: { findMany: mocks.findMany, updateMany: mocks.updateMany, deleteMany: mocks.deleteMany },
  },
}));
vi.mock('../src/lib/hash.js', () => ({ hash: vi.fn(), verifyHash: mocks.verifyHash }));
vi.mock('../src/lib/jwt.js', () => ({
  signAccess: vi.fn(),
  signRefresh: vi.fn(),
  verifyRefresh: mocks.verifyRefresh,
}));

import { logoutByToken } from '../src/services/auth.js';

describe('logoutByToken', () => {
  // Default setup: the token is valid for user-1, the user has two stored refresh
  // tokens, and none of them match unless a test says otherwise.
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyRefresh.mockReturnValue({ sub: 'user-1' });
    mocks.findMany.mockResolvedValue([
      { id: 'refresh-1', family: 'family-1', tokenHash: 'hash-1' },
      { id: 'refresh-2', family: 'family-2', tokenHash: 'hash-2' },
    ]);
    mocks.verifyHash.mockResolvedValue(false);
    mocks.updateMany.mockResolvedValue({ count: 1 });
  });

  it('deletes the matching refresh-token family (so the rotation grace window cannot revive it)', async () => {
    // The second stored token is the one that matches.
    mocks.verifyHash.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    await logoutByToken('valid-refresh');

    expect(mocks.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1', family: 'family-2' } });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it('revokes all active sessions when a valid token is no longer recognized', async () => {
    // A signed token that matches nothing stored looks like a replay, so every session is revoked.
    await logoutByToken('replayed-refresh');

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('does not change sessions for an invalid refresh token', async () => {
    mocks.verifyRefresh.mockImplementation(() => {
      throw new Error('invalid token');
    });

    await logoutByToken('invalid-refresh');

    expect(mocks.findMany).not.toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
});
