// Entry point of the backend. It starts the HTTP server and Socket.IO on the same port,
// and shuts down cleanly when the process gets a stop signal.

import 'dotenv/config';
import { createServer } from 'node:http';
import { Server as IOServer } from 'socket.io';
import { env } from './config/env.js';
import { buildApp } from './app.js';
import { logger } from './lib/logger.js';
import { attachSockets } from './sockets/index.js';
import { startNudges } from './services/push.js';

// Build the Express app and wrap it in a plain HTTP server, so Socket.IO can share the same port.
const app = buildApp();
const http = createServer(app);
const io = new IOServer(http, {
  cors: {
    origin:
      env.NODE_ENV === 'production' ? env.FRONTEND_ORIGIN : [...env.FRONTEND_ORIGIN, 'http://localhost:3000'],
    credentials: true,
  },
});
// Add the realtime chat events.
attachSockets(io);
// Friendly daily notifications for people who turned them on.
startNudges();

const server = http.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'FlatFit API listening');
});

/**
 * Stops the server cleanly when the host asks it to stop.
 * If open connections take more than 10 seconds, we exit anyway.
 */
function shutdown(sig: string) {
  logger.info({ sig }, 'graceful shutdown');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
