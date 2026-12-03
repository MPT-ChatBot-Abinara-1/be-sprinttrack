import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { config } from '../config.js';

let io: Server | null = null;

/** Inisialisasi server Socket.IO di atas HTTP server Express. */
export function initSocket(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: config.clientOrigin || '*',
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

/** Tutup seluruh koneksi Socket.IO secara bersih saat graceful shutdown. */
export async function closeSocket(): Promise<void> {
  if (!io) return;
  const activeIo = io;
  io = null;
  await new Promise<void>((resolve) => {
    activeIo.close(() => resolve());
  });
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
