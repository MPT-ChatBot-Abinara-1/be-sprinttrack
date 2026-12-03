import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { TaskStatus } from '@prisma/client';
import { prisma } from '../prisma.js';
import { config } from '../config.js';
import { normalizePhone } from '../utils/phone.js';
import { emitTaskStatusUpdated } from '../lib/socket.js';

const router = Router();

const MAX_TASK_ID_LENGTH = 100;
const MAX_PHONE_LENGTH = 32;
const MIN_LOG_MESSAGE_LENGTH = 3;
const MAX_LOG_MESSAGE_LENGTH = 1000;

const CHAT_STATUS_MAP: Record<string, TaskStatus> = {
  todo: 'TODO',
  to_do: 'TODO',
  'to do': 'TODO',
  belum: 'TODO',
  in_progress: 'IN_PROGRESS',
  'in progress': 'IN_PROGRESS',
  inprogress: 'IN_PROGRESS',
  progress: 'IN_PROGRESS',
  jalan: 'IN_PROGRESS',
  proses: 'IN_PROGRESS',
  kerjakan: 'IN_PROGRESS',
  dikerjakan: 'IN_PROGRESS',
  wip: 'IN_PROGRESS',
  review: 'REVIEW',
  cek: 'REVIEW',
  tinjau: 'REVIEW',
  done: 'DONE',
  selesai: 'DONE',
  kelar: 'DONE',
  finish: 'DONE',
  finished: 'DONE',
  completed: 'DONE',
};

function mapChatStatus(input: unknown): TaskStatus | null {
  if (typeof input !== 'string') return null;
  const key = input.trim().toLowerCase();
  return CHAT_STATUS_MAP[key] ?? null;
}

function safeCompareSecret(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Middleware proteksi akses internal microservice bot via header x-bot-api-key. */
export function requireBotApiKey(req: Request, res: Response, next: NextFunction) {
  const xBotApiKey = req.headers['x-bot-api-key'];
  const token = typeof xBotApiKey === 'string' ? xBotApiKey.trim() : '';

  if (!token || !safeCompareSecret(token, config.botApiKey)) {
    return res.status(401).json({ message: 'Akses bot tidak valid' });
  }
  next();
}

router.use(requireBotApiKey);

async function findBotTask(rawId: string) {
  const trimmed = rawId.trim();
  const codeMatch = trimmed.match(/^#?T?-?(\d+)$/i);
  if (codeMatch) {
    return prisma.task.findUnique({
      where: { code: Number(codeMatch[1]) },
      include: {
        assignee: { select: { id: true, name: true } },
      },
    });
  }
  return prisma.task.findFirst({
    where: { id: { equals: trimmed, mode: 'insensitive' } },
    include: {
      assignee: { select: { id: true, name: true } },
    },
  });
}

async function verifyTaskOwnership(rawTaskId: string, rawPhone: string) {
  const phone = normalizePhone(rawPhone);
  const user = phone
    ? await prisma.user.findUnique({
        where: { phone },
        select: { id: true, name: true, email: true, phone: true, role: true, division: true },
      })
    : null;

  if (!user) {
    return { isOwner: false as const, reason: 'USER_NOT_FOUND' as const };
  }

  const task = await findBotTask(rawTaskId);
  if (!task) {
    return { isOwner: false as const, reason: 'TASK_NOT_FOUND' as const };
  }

  if (user.role === 'GM' || user.role === 'STAFF_AHLI') {
    return { isOwner: true as const, user, task };
  }

  if (task.assigneeId === user.id) {
    return { isOwner: true as const, user, task };
  }

  return {
    isOwner: false as const,
    reason: 'NOT_ASSIGNED_TO_USER' as const,
    assignedTo: task.assignee?.name ?? null,
  };
}

/** GET /api/v1/bot/users/by-phone/:phone */
router.get('/users/by-phone/:phone', async (req, res) => {
  try {
    const rawPhone = String(req.params.phone ?? '').trim();
    if (!rawPhone || rawPhone.length > MAX_PHONE_LENGTH) {
      return res.status(400).json({ message: 'Format nomor WhatsApp tidak valid' });
    }
    const phone = normalizePhone(rawPhone);

    if (!phone) {
      return res
        .status(404)
        .json({ message: 'Nomor WhatsApp tidak terdaftar dalam sistem SprintTrack' });
    }

    const user = await prisma.user.findUnique({
      where: { phone },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        division: true,
      },
    });

    if (!user) {
      return res
        .status(404)
        .json({ message: 'Nomor WhatsApp tidak terdaftar dalam sistem SprintTrack' });
    }

    return res.status(200).json({ data: user });
  } catch (err) {
    console.error('bot users/by-phone error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
});

/** POST /api/v1/bot/tasks/verify-ownership */
router.post('/tasks/verify-ownership', async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ message: 'Payload verifikasi kepemilikan tidak valid' });
    }
    const taskId = typeof req.body.taskId === 'string' ? req.body.taskId.trim() : '';
    const rawSenderPhone = req.body.senderPhone ?? req.body.phone;
    const senderPhone = typeof rawSenderPhone === 'string' ? rawSenderPhone.trim() : '';

    if (
      !taskId ||
      !senderPhone ||
      taskId.length > MAX_TASK_ID_LENGTH ||
      senderPhone.length > MAX_PHONE_LENGTH
    ) {
      return res.status(400).json({ message: 'Field taskId dan senderPhone wajib diisi' });
    }

    const result = await verifyTaskOwnership(taskId, senderPhone);
    return res.status(200).json({ ...result, data: result });
  } catch (err) {
    console.error('bot verify-ownership error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
});

/** GET /api/v1/bot/tasks/mine */
router.get('/tasks/mine', async (req, res) => {
  try {
    const rawPhone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
    if (!rawPhone || rawPhone.length > MAX_PHONE_LENGTH) {
      return res.status(400).json({ message: 'Parameter phone wajib diisi' });
    }

    const phone = normalizePhone(rawPhone);
    if (!phone) {
      return res.status(400).json({ message: 'Format parameter phone tidak valid' });
    }

    const user = await prisma.user.findUnique({ where: { phone } });
    if (!user) {
      return res
        .status(404)
        .json({ message: 'Nomor WhatsApp tidak terdaftar dalam sistem SprintTrack' });
    }

    const taskSelect = {
      code: true,
      title: true,
      status: true,
      priority: true,
      deadline: true,
      division: true,
      assignee: { select: { name: true } },
      userStory: {
        select: {
          title: true,
          sprint: { select: { name: true } },
        },
      },
    };

    let tasks = await prisma.task.findMany({
      where: { assigneeId: user.id, status: { not: 'DONE' } },
      orderBy: { code: 'asc' },
      select: taskSelect,
    });

    if (tasks.length === 0) {
      tasks = await prisma.task.findMany({
        where: {
          userStory: {
            sprint: { isActive: true },
          },
        },
        orderBy: { code: 'asc' },
        select: taskSelect,
      });
    }

    return res.json({ data: tasks });
  } catch (err) {
    console.error('bot tasks/mine error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
});

/** PATCH /api/v1/bot/tasks/:id/status */
router.patch('/tasks/:id/status', async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ message: 'Payload pembaruan status tidak valid' });
    }

    const rawId = String(req.params.id ?? '').trim();
    if (!rawId || rawId.length > MAX_TASK_ID_LENGTH) {
      return res.status(400).json({ message: 'ID tugas tidak valid' });
    }

    const rawPhone = req.body.updatedByPhone ?? req.body.phone;
    const senderPhone = typeof rawPhone === 'string' ? rawPhone.trim() : '';
    if (!senderPhone || senderPhone.length > MAX_PHONE_LENGTH) {
      return res.status(400).json({ message: 'Nomor pengirim (phone) wajib diisi' });
    }

    const mappedStatus = mapChatStatus(req.body.status);
    if (!mappedStatus) {
      return res.status(400).json({
        message: `Status harus salah satu dari: ${Object.keys(TaskStatus).join(', ')}`,
      });
    }

    const ownership = await verifyTaskOwnership(rawId, senderPhone);
    if (!ownership.isOwner) {
      if (ownership.reason === 'USER_NOT_FOUND') {
        return res
          .status(404)
          .json({ message: 'Nomor WhatsApp tidak terdaftar dalam sistem SprintTrack' });
      }
      if (ownership.reason === 'TASK_NOT_FOUND') {
        return res.status(404).json({ message: `Tugas ${rawId} tidak ditemukan` });
      }
      return res.status(403).json({
        message: `Akses ditolak: tugas ini ditugaskan kepada ${ownership.assignedTo ?? 'anggota lain'}`,
      });
    }

    const { user, task } = ownership;
    let finalStatus: TaskStatus = mappedStatus;
    let redirectedToReview = false;

    if (user.role === 'STAFF' && mappedStatus === 'DONE') {
      finalStatus = 'REVIEW';
      redirectedToReview = true;
    }

    const updatedTask = await prisma.$transaction(async (tx) => {
      const updated = await tx.task.update({
        where: { id: task.id },
        data: { status: finalStatus },
        include: {
          assignee: { select: { id: true, name: true, role: true } },
        },
      });

      await tx.activityLog.create({
        data: {
          taskId: task.id,
          userId: user.id,
          message: `[WhatsApp Bot] Status tugas diubah menjadi ${finalStatus} oleh ${user.name} via WhatsApp`,
        },
      });

      return updated;
    });

    emitTaskStatusUpdated({
      taskId: updatedTask.id,
      status: updatedTask.status,
      updatedBy: user.name,
      source: 'whatsapp_bot',
    });

    return res.status(200).json({
      message: redirectedToReview
        ? 'Status tugas diarahkan ke REVIEW karena penyelesaian tugas memerlukan verifikasi Staff Ahli'
        : 'Status tugas berhasil diperbarui via WhatsApp',
      redirectedToReview,
      data: updatedTask,
    });
  } catch (err) {
    console.error('bot update status error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
});

/** POST /api/v1/bot/tasks/:id/logs */
router.post('/tasks/:id/logs', async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ message: 'Payload log aktivitas tidak valid' });
    }

    const rawId = String(req.params.id ?? '').trim();
    if (!rawId || rawId.length > MAX_TASK_ID_LENGTH) {
      return res.status(400).json({ message: 'ID tugas tidak valid' });
    }

    const rawPhone = req.body.authorPhone ?? req.body.phone;
    const authorPhone = typeof rawPhone === 'string' ? rawPhone.trim() : '';
    if (!authorPhone || authorPhone.length > MAX_PHONE_LENGTH) {
      return res.status(400).json({ message: 'Nomor pengirim (phone) wajib diisi' });
    }

    const rawMessage = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (
      rawMessage.length < MIN_LOG_MESSAGE_LENGTH ||
      rawMessage.length > MAX_LOG_MESSAGE_LENGTH
    ) {
      return res.status(400).json({
        message: `Pesan log wajib diisi antara ${MIN_LOG_MESSAGE_LENGTH} hingga ${MAX_LOG_MESSAGE_LENGTH} karakter`,
      });
    }

    const normalizedPhone = normalizePhone(authorPhone);
    const user = normalizedPhone
      ? await prisma.user.findUnique({
          where: { phone: normalizedPhone },
          select: { id: true, name: true, role: true },
        })
      : null;

    if (!user) {
      return res
        .status(404)
        .json({ message: 'Nomor WhatsApp tidak terdaftar dalam sistem SprintTrack' });
    }

    const task = await findBotTask(rawId);
    if (!task) {
      return res.status(404).json({ message: `Tugas ${rawId} tidak ditemukan` });
    }

    const log = await prisma.activityLog.create({
      data: {
        taskId: task.id,
        userId: user.id,
        message: `[WhatsApp] ${rawMessage}`,
      },
    });

    return res.status(201).json({
      message: 'Log aktivitas berhasil dicatat',
      data: {
        id: log.id,
        code: task.code,
        title: task.title,
        message: log.message,
      },
    });
  } catch (err) {
    console.error('bot log error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
});

export default router;
