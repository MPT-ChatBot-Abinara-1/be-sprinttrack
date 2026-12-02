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

export const config = {
  port: Number(process.env.PORT) || 4000,
  jwtSecret,
  botApiKey,
  githubWebhookSecret: process.env.GITHUB_WEBHOOK_SECRET ?? '',
};
