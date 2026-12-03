// Realtime events over Socket.IO: chat messages, typing, read receipts, matches, blocks and agreements.
// Other parts of the backend call the emit helpers at the bottom of this file.

import type { Server, Socket } from 'socket.io';
import { verifyAccess } from '../lib/jwt.js';
import { isSessionRevoked } from '../lib/sessions.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';

// The Socket.IO server, saved so the emit helpers below can use it from anywhere.
let ioRef: Server | null = null;

// True if the user is one of the two people in the match.
async function isMember(matchId: string, userId: string): Promise<boolean> {
  const m = await prisma.match.findUnique({ where: { id: matchId } });
  return !!m && (m.userA === userId || m.userB === userId);
}

/**
 * Sets up Socket.IO: checks the login token on connect, puts each user in their own room,
 * and handles the "typing" and "read" events.
 */
export function attachSockets(io: Server): void {
  ioRef = io;

  // Every socket must send a valid access token, in auth.token or the token query param.
  io.use((socket, next) => {
    try {
      const token = (socket.handshake.auth as any)?.token || socket.handshake.query?.token;
      if (!token) return next(new Error('unauthorised'));
      const payload = verifyAccess(String(token));
      if (isSessionRevoked(payload.sid)) return next(new Error('unauthorised'));
      (socket as any).userId = payload.sub;
      (socket as any).sid = payload.sid;
      next();
    } catch {
      next(new Error('unauthorised'));
    }
  });

  // Each user joins the room "user:<id>", so we can reach all their open tabs and devices.
  io.on('connection', (socket: Socket) => {
    const userId = (socket as any).userId as string;
    socket.join(`user:${userId}`);
    // Also join a room per login session, so logout can disconnect exactly this session's sockets.
    socket.join(`session:${(socket as any).sid}`);
    logger.info({ userId }, 'socket connected');

    // "typing": pass a typing signal to the other person in the match.
    socket.on('typing', async ({ matchId }: { matchId: string }) => {
      if (!(await isMember(matchId, userId))) return;
      const match = await prisma.match.findUnique({ where: { id: matchId } });
      if (!match) return;
      const otherId = match.userA === userId ? match.userB : match.userA;
      io.to(`user:${otherId}`).emit('typing', { matchId, userId });
    });

    // "read": mark the other person's messages as read and tell them.
    socket.on('read', async ({ matchId }: { matchId: string }) => {
      if (!(await isMember(matchId, userId))) return;
      await prisma.message.updateMany({
        where: { matchId, senderId: { not: userId }, readAt: null },
        data: { readAt: new Date() },
      });
      const match = await prisma.match.findUnique({ where: { id: matchId } });
      if (!match) return;
      const otherId = match.userA === userId ? match.userB : match.userA;
      io.to(`user:${otherId}`).emit('read', { matchId, by: userId });
    });

    socket.on('disconnect', () => logger.info({ userId }, 'socket disconnected'));
  });
}

/** Sends a new chat message to a user live. */
export function emitMessage(toUserId: string, message: any): void {
  if (!ioRef) return;
  ioRef.to(`user:${toUserId}`).emit('message', message);
}

/** True when the user has the app open right now (a live socket). */
export async function isOnline(userId: string): Promise<boolean> {
  if (!ioRef) return false;
  return (await ioRef.in(`user:${userId}`).fetchSockets()).length > 0;
}

/** Tells both users that they just matched. */
export function emitMatchEvent(aUserId: string, bUserId: string, matchId: string): void {
  if (!ioRef) return;
  ioRef.to(`user:${aUserId}`).emit('match', { matchId, with: bUserId });
  ioRef.to(`user:${bUserId}`).emit('match', { matchId, with: aUserId });
}

/** Sends a typing signal from the server. Demo flatmates use this. */
export function emitTyping(toUserId: string, matchId: string, fromUserId: string): void {
  ioRef?.to(`user:${toUserId}`).emit('typing', { matchId, userId: fromUserId });
}

/** Tells both users about a block or unblock, so lists, decks and chats update at once. */
export function emitBlockChange(blockerId: string, blockedId: string, blocked: boolean): void {
  const event = blocked ? 'blocked' : 'unblocked';
  ioRef?.to(`user:${blockerId}`).emit(event, { blockerId, blockedId });
  ioRef?.to(`user:${blockedId}`).emit(event, { blockerId, blockedId });
}

/** A profile changed somewhere, so every open deck should fetch again. This is cheap because decks are cached per user. */
export function broadcastDiscoverRefresh(userId: string, city: string | null, gender: string | null): void {
  // Apps only reload their deck when the city and gender match their own (see discover-flow),
  // so one signup does not make every online user reload.
  ioRef?.emit('discover:refresh', { userId, city, gender });
}

/** Sends a read receipt from the server. Demo flatmates "read" your message before they reply. */
export function emitRead(toUserId: string, matchId: string, byUserId: string): void {
  ioRef?.to(`user:${toUserId}`).emit('read', { matchId, by: byUserId });
}

/** Tells a user that the agreement changed, for example the other side accepted it. */
export function emitAgreement(toUserId: string, agreement: unknown): void {
  ioRef?.to(`user:${toUserId}`).emit('agreement', agreement);
}

/** Disconnects every open socket of one login session (used by logout). */
export function disconnectSession(sid: string): void {
  ioRef?.in(`session:${sid}`).disconnectSockets(true);
}

/** What a live match request shows: who liked me, and whether they used a boost. */
export type LikeRequest = {
  fromUserId: string;
  name: string;
  gender: string | null;
  city: string | null;
  occupation: string | null;
  avatar: string | null;
  age: number | null;
  boosted: boolean;
};

/** Tells someone, live, that a person liked or boosted them, so they can accept or decline right away. */
export function emitLikeReceived(toUserId: string, request: LikeRequest): void {
  ioRef?.to(`user:${toUserId}`).emit('like:received', request);
}
