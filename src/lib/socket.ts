import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';

let io: Server | null = null;

/** Inisialisasi server Socket.IO di atas HTTP server Express. */
export function initSocket(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    },
  });

  io.on('connection', (socket) => {
    console.log(`[Socket.IO] Client terhubung: ${socket.id}`);
    socket.on('disconnect', () => {
      console.log(`[Socket.IO] Client terputus: ${socket.id}`);
    });
  });

  return io;
}

/** Siarkan pembaruan kartu tugas secara real-time dengan graceful degradation. */
export function emitTaskStatusUpdated(payload: Record<string, unknown>): void {
  try {
    if (!io) return;
    io.emit('task:updated', payload);
  } catch (err) {
    console.error('[Socket.IO] Gagal menyiarkan event task:updated:', err);
  }
}
