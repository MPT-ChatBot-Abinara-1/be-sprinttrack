import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { createApp as CreateAppFn } from '../src/app.js';
import type { createGracefulShutdown as CreateGracefulShutdownFn } from '../src/shutdown.js';
import {
  API_RATE_LIMIT_MAX,
  API_RATE_LIMIT_WINDOW_MS,
  LOGIN_RATE_LIMIT_MAX,
  LOGIN_RATE_LIMIT_WINDOW_MS,
} from '../src/middleware/rateLimit.js';

let createApp: typeof CreateAppFn;
let createGracefulShutdown: typeof CreateGracefulShutdownFn;

before(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-sprinttrack';
  process.env.BOT_API_KEY = process.env.BOT_API_KEY || 'test-bot-api-key-sprinttrack';
  const appMod = await import('../src/app.js');
  const shutdownMod = await import('../src/shutdown.js');
  createApp = appMod.createApp;
  createGracefulShutdown = shutdownMod.createGracefulShutdown;
});

async function startTestServer() {
  const app = createApp();
  const server = createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections?.();
    });
  return { server, baseUrl, close };
}

describe('rate limit configuration and enforcement', () => {
  it('defines exact spec limits: 10 login/15m and 120 API requests/1m', () => {
    assert.equal(LOGIN_RATE_LIMIT_MAX, 10);
    assert.equal(LOGIN_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000);
    assert.equal(API_RATE_LIMIT_MAX, 120);
    assert.equal(API_RATE_LIMIT_WINDOW_MS, 60 * 1000);
  });

  it('blocks the 11th login attempt from the same IP with HTTP 429', async () => {
    const { baseUrl, close } = await startTestServer();
    try {
      for (let i = 1; i <= 10; i++) {
        const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'not-an-email', password: 'secret' }),
        });
        assert.equal(res.status, 400, `attempt #${i} should reach validation, not 429`);
      }

      const blocked = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email', password: 'secret' }),
      });
      assert.equal(blocked.status, 429);
      const body = (await blocked.json()) as { message?: string };
      assert.match(body.message ?? '', /Terlalu banyak percobaan login/i);
    } finally {
      await close();
    }
  });

  it('blocks the 121st general API request per minute from the same IP with HTTP 429', async () => {
    const { baseUrl, close } = await startTestServer();
    try {
      for (let i = 1; i <= 120; i++) {
        const res = await fetch(`${baseUrl}/api/v1/bot/tasks/mine`);
        assert.equal(res.status, 401, `request #${i} should be checked by auth, not 429`);
      }

      const blocked = await fetch(`${baseUrl}/api/v1/bot/tasks/mine`);
      assert.equal(blocked.status, 429);
      const body = (await blocked.json()) as { message?: string };
      assert.match(body.message ?? '', /Terlalu banyak permintaan/i);
    } finally {
      await close();
    }
  });
});

describe('public and bot endpoint validation hardening', () => {
  it('sets security headers, disables x-powered-by, and handles malformed JSON and 404 cleanly', async () => {
    const { baseUrl, close } = await startTestServer();
    try {
      const notFound = await fetch(`${baseUrl}/unknown-route`);
      assert.equal(notFound.status, 404);
      assert.equal(notFound.headers.get('x-powered-by'), null);
      assert.equal(notFound.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(notFound.headers.get('x-frame-options'), 'DENY');

      const badJson = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"broken":',
      });
      assert.equal(badJson.status, 400);
      const body = (await badJson.json()) as { message?: string };
      assert.match(body.message ?? '', /JSON tidak valid/i);
    } finally {
      await close();
    }
  });

  it('enforces strict x-bot-api-key header and payload validation on bot endpoints', async () => {
    const { baseUrl, close } = await startTestServer();
    const apiKey = process.env.BOT_API_KEY!;
    try {
      // Legacy x-bot-key header must be rejected
      const legacyHeaderRes = await fetch(`${baseUrl}/api/v1/bot/tasks/mine?phone=6281234567890`, {
        headers: { 'x-bot-key': apiKey },
      });
      assert.equal(legacyHeaderRes.status, 401);

      // Missing phone query param on /tasks/mine -> 400
      const missingPhoneRes = await fetch(`${baseUrl}/api/v1/bot/tasks/mine`, {
        headers: { 'x-bot-api-key': apiKey },
      });
      assert.equal(missingPhoneRes.status, 400);

      // Missing fields on /tasks/verify-ownership -> 400
      const invalidOwnershipRes = await fetch(`${baseUrl}/api/v1/bot/tasks/verify-ownership`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-bot-api-key': apiKey },
        body: JSON.stringify({ taskId: '' }),
      });
      assert.equal(invalidOwnershipRes.status, 400);

      // Missing phone on PATCH /tasks/:id/status -> 400
      const invalidStatusRes = await fetch(`${baseUrl}/api/v1/bot/tasks/T-101/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-bot-api-key': apiKey },
        body: JSON.stringify({ status: 'IN_PROGRESS' }),
      });
      assert.equal(invalidStatusRes.status, 400);

      // Short log message on POST /tasks/:id/logs -> 400
      const shortLogRes = await fetch(`${baseUrl}/api/v1/bot/tasks/T-101/logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-bot-api-key': apiKey },
        body: JSON.stringify({ phone: '6281234567890', message: 'ok' }),
      });
      assert.equal(shortLogRes.status, 400);
    } finally {
      await close();
    }
  });
});

describe('backend graceful shutdown', () => {
  it('closes Socket.IO, stops HTTP server, disconnects Prisma, and exits with code 0 idempotently', async () => {
    const server = createServer((_req, res) => {
      res.end('ok');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    assert.equal(server.listening, true);

    const events: string[] = [];
    const exitCodes: number[] = [];

    const shutdown = createGracefulShutdown({
      server,
      closeSocket: async () => {
        events.push('socket_closed');
      },
      disconnectPrisma: async () => {
        events.push('prisma_disconnected');
      },
      exit: (code) => {
        exitCodes.push(code);
      },
      log: { log: () => {}, warn: () => {}, error: () => {} },
    });

    await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);

    assert.equal(server.listening, false);
    assert.deepEqual(events, ['socket_closed', 'prisma_disconnected']);
    assert.deepEqual(exitCodes, [0]);
  });
});
