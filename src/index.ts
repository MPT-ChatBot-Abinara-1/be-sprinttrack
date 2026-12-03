import { createServer } from 'node:http';
import { app } from './app.js';
import { config } from './config.js';
import { closeSocket, initSocket } from './lib/socket.js';
import { prisma } from './prisma.js';
import { createGracefulShutdown } from './shutdown.js';

const server = createServer(app);
initSocket(server);

const shutdown = createGracefulShutdown({
  server,
  closeSocket,
  disconnectPrisma: () => prisma.$disconnect(),
});

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled Promise Rejection pada backend:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught Exception pada backend:', err);
  void shutdown('UNCAUGHT_EXCEPTION');
});

server.listen(config.port, () => {
  console.log(`SprintTrack API berjalan di http://localhost:${config.port}`);
});
