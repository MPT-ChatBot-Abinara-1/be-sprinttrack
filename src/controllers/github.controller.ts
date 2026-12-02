import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from '../prisma.js';
import { config } from '../config.js';
import { emitTaskStatusUpdated } from '../lib/socket.js';

const CLOSING_KEYWORD_REGEX =
  /(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\s+#([A-Za-z0-9-]+)/gi;

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

interface GithubCommit {
  id?: string;
  message?: string;
  url?: string;
  author?: {
    name?: string;
    email?: string;
  };
}

interface GithubPullRequest {
  title?: string;
  body?: string | null;
  html_url?: string;
  merged?: boolean;
  base?: { ref?: string };
  merged_by?: { login?: string; email?: string; name?: string };
}

interface GithubWebhookPayload {
  action?: string;
  commits?: GithubCommit[];
  pull_request?: GithubPullRequest;
  repository?: { html_url?: string; full_name?: string };
  sender?: { login?: string; email?: string };
}

function extractTaskRefs(text: string): string[] {
  const refs = new Set<string>();
  CLOSING_KEYWORD_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CLOSING_KEYWORD_REGEX.exec(text)) !== null) {
    refs.add(match[2]);
  }
  return [...refs];
}

async function findTaskByRef(ref: string) {
  const trimmed = ref.trim();
  const codeMatch = trimmed.match(/^T?-?(\d+)$/i);
  if (codeMatch) {
    return prisma.task.findUnique({ where: { code: Number(codeMatch[1]) } });
  }
  return prisma.task.findFirst({
    where: { id: { equals: trimmed, mode: 'insensitive' } },
  });
}

async function resolveActorUserId(preferredEmail?: string | null, fallbackUserId?: string | null) {
  if (preferredEmail) {
    const byEmail = await prisma.user.findUnique({
      where: { email: preferredEmail.trim().toLowerCase() },
      select: { id: true },
    });
    if (byEmail) return byEmail.id;
  }
  if (fallbackUserId) return fallbackUserId;

  const lead = await prisma.user.findFirst({
    where: { role: { in: ['GM', 'STAFF_AHLI'] } },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (lead) return lead.id;

  const anyUser = await prisma.user.findFirst({ select: { id: true } });
  return anyUser?.id ?? null;
}

async function processPushEvent(payload: GithubWebhookPayload) {
  const commits = Array.isArray(payload.commits) ? payload.commits : [];
  for (const commit of commits) {
    const message = String(commit.message ?? '');
    if (!message) continue;

    const refs = extractTaskRefs(message);
    for (const ref of refs) {
      const task = await findTaskByRef(ref);
      if (!task || task.status !== 'IN_PROGRESS') continue;

      const userId = await resolveActorUserId(commit.author?.email, task.assigneeId);
      if (!userId) continue;

      const authorName = commit.author?.name || 'GitHub Contributor';
      const commitUrl = commit.url || payload.repository?.html_url || '';

      await prisma.$transaction([
        prisma.task.update({
          where: { id: task.id },
          data: { status: 'REVIEW' },
        }),
        prisma.activityLog.create({
          data: {
            taskId: task.id,
            userId,
            message: `[GitHub Sync] Tugas diajukan ke Review melalui commit: "${message}" oleh ${authorName}${commitUrl ? ` (${commitUrl})` : ''}`,
          },
        }),
      ]);

      emitTaskStatusUpdated({
        taskId: task.id,
        status: 'REVIEW',
        source: 'github',
      });
    }
  }
}

async function processPullRequestEvent(payload: GithubWebhookPayload) {
  const pr = payload.pull_request;
  if (payload.action !== 'closed' || !pr?.merged) return;
  if (pr.base?.ref && pr.base.ref !== 'main') return;

  const combinedText = `${pr.title ?? ''}\n${pr.body ?? ''}`;
  const refs = extractTaskRefs(combinedText);
  if (refs.length === 0) return;

  const mergerEmail = pr.merged_by?.email || payload.sender?.email;
  let mergerUser = mergerEmail
    ? await prisma.user.findUnique({
        where: { email: mergerEmail.trim().toLowerCase() },
        select: { id: true, name: true, role: true },
      })
    : null;

  if (!mergerUser && pr.merged_by?.login) {
    mergerUser = await prisma.user.findFirst({
      where: {
        name: { equals: pr.merged_by.login, mode: 'insensitive' },
        role: { in: ['GM', 'STAFF_AHLI'] },
      },
      select: { id: true, name: true, role: true },
    });
  }

  // Jika pengirim merge teridentifikasi di DB namun bukan GM/STAFF_AHLI, jangan langsung DONE
  if (mergerUser && mergerUser.role === 'STAFF') return;

  const leadId =
    mergerUser?.id ??
    (await prisma.user.findFirst({
      where: { role: { in: ['GM', 'STAFF_AHLI'] } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    }))?.id;

  if (!leadId) return;

  const mergerName = mergerUser?.name || pr.merged_by?.login || payload.sender?.login || 'Lead';
  const prUrl = pr.html_url || payload.repository?.html_url || '';

  for (const ref of refs) {
    const task = await findTaskByRef(ref);
    if (!task || (task.status !== 'REVIEW' && task.status !== 'IN_PROGRESS')) continue;

    await prisma.$transaction([
      prisma.task.update({
        where: { id: task.id },
        data: { status: 'DONE' },
      }),
      prisma.activityLog.create({
        data: {
          taskId: task.id,
          userId: leadId,
          message: `[GitHub Sync] Pull Request di-merge ke main oleh ${mergerName}: "${pr.title ?? ''}"${prUrl ? ` (${prUrl})` : ''}`,
        },
      }),
    ]);

    emitTaskStatusUpdated({
      taskId: task.id,
      status: 'DONE',
      source: 'github',
    });
  }
}

async function processGithubWebhookEvent(eventName: string, payload: GithubWebhookPayload) {
  if (eventName === 'push' || (!eventName && Array.isArray(payload.commits))) {
    await processPushEvent(payload);
  } else if (eventName === 'pull_request') {
    await processPullRequestEvent(payload);
  }
}

/** POST /api/v1/integrations/github/webhook */
export async function handleGithubWebhook(req: RawBodyRequest, res: Response) {
  const signature = req.headers['x-hub-signature-256'];
  if (typeof signature !== 'string' || !signature.trim()) {
    return res.status(401).json({ message: 'Header x-hub-signature-256 tidak ditemukan' });
  }

  if (!config.githubWebhookSecret) {
    return res.status(503).json({ message: 'GITHUB_WEBHOOK_SECRET belum dikonfigurasi' });
  }

  const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
  const expectedSig =
    'sha256=' + createHmac('sha256', config.githubWebhookSecret).update(rawBody).digest('hex');

  const sigBuf = Buffer.from(signature.trim());
  const expectedBuf = Buffer.from(expectedSig);

  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return res.status(403).json({ message: 'Signature webhook GitHub tidak valid' });
  }

  const eventName = String(req.headers['x-github-event'] ?? '').toLowerCase();
  const payload = (req.body ?? {}) as GithubWebhookPayload;

  // Kembalikan respon cepat < 1 detik, lalu proses database secara asinkron
  res.status(200).json({ received: true });

  setImmediate(() => {
    processGithubWebhookEvent(eventName, payload).catch((err) => {
      console.error('[GitHub Webhook] Async processing error:', err);
    });
  });
}
