import rateLimit, { type Options } from 'express-rate-limit';

export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX = 10;

export const API_RATE_LIMIT_WINDOW_MS = 60 * 1000;
export const API_RATE_LIMIT_MAX = 120;

export function createLoginRateLimiter(overrides: Partial<Options> = {}) {
  return rateLimit({
    windowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
    limit: LOGIN_RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    statusCode: 429,
    message: {
      message: 'Terlalu banyak percobaan login. Silakan coba lagi setelah 15 menit.',
    },
    ...overrides,
  });
}

export function createApiRateLimiter(overrides: Partial<Options> = {}) {
  return rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    limit: API_RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    statusCode: 429,
    message: {
      message: 'Terlalu banyak permintaan dari IP ini. Silakan coba lagi dalam 1 menit.',
    },
    ...overrides,
  });
}

export const loginRateLimiter = createLoginRateLimiter();
export const apiRateLimiter = createApiRateLimiter();
