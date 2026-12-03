import dotenv from 'dotenv';

dotenv.config();

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  throw new Error('JWT_SECRET belum diset di environment');
}

const botApiKey = process.env.BOT_API_KEY;
if (!botApiKey) {
  throw new Error('BOT_API_KEY belum diset di environment');
}

function parseTrustProxy(raw: string | undefined): boolean | number | string {
  if (!raw) return false;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  const asNum = Number(trimmed);
  if (Number.isInteger(asNum) && asNum >= 0) return asNum;
  return raw.trim();
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  jwtSecret,
  botApiKey,
  githubWebhookSecret: process.env.GITHUB_WEBHOOK_SECRET ?? '',
  clientOrigin: process.env.CLIENT_ORIGIN?.trim() || '',
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
};
