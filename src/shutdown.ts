import type { Server as HttpServer } from 'node:http';

export interface GracefulShutdownDeps {
  server: Pick<HttpServer, 'close'> & { closeIdleConnections?: () => void };
  closeSocket?: () => Promise<void>;
  disconnectPrisma: () => Promise<void>;
  exit?: (code: number) => void;
  timeoutMs?: number;
  log?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export function createGracefulShutdown(deps: GracefulShutdownDeps) {
  const {
    server,
    closeSocket,
    disconnectPrisma,
    exit = (code: number) => process.exit(code),
    timeoutMs = 10_000,
    log = console,
  } = deps;

  let shuttingDown = false;

  return async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) {
      log.warn(`[Shutdown] Sinyal ${signal} diabaikan karena proses shutdown sedang berlangsung.`);
      return;
    }
    shuttingDown = true;
    log.log(`[Shutdown] Menerima sinyal ${signal}. Menghentikan layanan SprintTrack API...`);

    const forceExitTimer = setTimeout(() => {
      log.error('[Shutdown] Batas waktu graceful shutdown terlampaui. Keluar secara paksa.');
      exit(1);
    }, timeoutMs);
    forceExitTimer.unref?.();

    let exitCode = 0;

    try {
      if (closeSocket) {
        await closeSocket();
      }

      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err && (err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
            reject(err);
            return;
          }
          resolve();
        });
        server.closeIdleConnections?.();
      });

      log.log('[Shutdown] HTTP server berhenti menerima permintaan baru.');
    } catch (err) {
      exitCode = 1;
      log.error('[Shutdown] Gagal menutup HTTP server secara bersih:', err);
    }

    try {
      await disconnectPrisma();
      log.log('[Shutdown] Koneksi pool Prisma PostgreSQL berhasil diputus.');
    } catch (err) {
      exitCode = 1;
      log.error('[Shutdown] Gagal memutus koneksi Prisma:', err);
    }

    clearTimeout(forceExitTimer);
    log.log(`[Shutdown] Layanan berhasil dihentikan dengan kode keluar ${exitCode}.`);
    exit(exitCode);
  };
}
