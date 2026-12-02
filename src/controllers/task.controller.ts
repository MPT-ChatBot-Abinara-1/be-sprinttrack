import type { Request, Response } from 'express';
import { Division, Priority, Prisma, TaskStatus } from '@prisma/client';
import { prisma } from '../prisma.js';
import { emitTaskStatusUpdated } from '../lib/socket.js';

const VALID_DIVISIONS: Division[] = ['MEKANIK', 'ELEKTRIK', 'PEMROGRAMAN'];
const VALID_PRIORITIES: Priority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const VALID_STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'];

const PRIORITY_WEIGHT: Record<Priority, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

const taskInclude = {
  assignee: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      division: true,
    },
  },
  userStory: {
    select: {
      id: true,
      title: true,
      deadline: true,
      sprintId: true,
    },
  },
  activityLogs: {
    orderBy: { createdAt: 'desc' as const },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          role: true,
        },
      },
    },
  },
} satisfies Prisma.TaskInclude;

type TaskWithRelations = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

function formatTask(task: TaskWithRelations) {
  return {
    ...task,
    storyId: task.userStoryId,
    story: task.userStory,
    logs: task.activityLogs,
  };
}

function findTaskWhere(rawId: string): Prisma.TaskWhereUniqueInput {
  const match = rawId.trim().match(/^T?-?(\d+)$/i);
  if (match) {
    return { code: Number(match[1]) };
  }
  return { id: rawId.trim() };
}

/** GET /api/v1/tasks?division=&sprintId= */
export async function getTasks(req: Request, res: Response) {
  try {
    const rawDivision = typeof req.query.division === 'string' ? req.query.division.trim() : '';
    const rawSprintId = typeof req.query.sprintId === 'string' ? req.query.sprintId.trim() : '';

    const where: Prisma.TaskWhereInput = {};

    if (rawDivision) {
      const normalizedDivision = rawDivision.toUpperCase() as Division;
      if (!VALID_DIVISIONS.includes(normalizedDivision)) {
        return res.status(400).json({
          message: `Filter division harus salah satu dari: ${VALID_DIVISIONS.join(', ')}`,
        });
      }
      where.division = normalizedDivision;
    }

    if (rawSprintId) {
      where.userStory = { sprintId: rawSprintId };
    }

    const tasks = await prisma.task.findMany({
      where,
      include: taskInclude,
    });

    tasks.sort((a, b) => {
      const priorityDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
      if (priorityDiff !== 0) return priorityDiff;

      const timeA = a.deadline ? a.deadline.getTime() : Number.POSITIVE_INFINITY;
      const timeB = b.deadline ? b.deadline.getTime() : Number.POSITIVE_INFINITY;
      if (timeA !== timeB) return timeA - timeB;

      return a.code - b.code;
    });

    return res.status(200).json({ data: tasks.map(formatTask) });
  } catch (err) {
    console.error('getTasks error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

/** GET /api/v1/tasks/:id */
export async function getTaskById(req: Request, res: Response) {
  try {
    const rawId = String(req.params.id ?? '');
    const task = await prisma.task.findUnique({
      where: findTaskWhere(rawId),
      include: {
        ...taskInclude,
        reviews: {
          orderBy: { createdAt: 'desc' },
          include: {
            reviewer: {
              select: {
                id: true,
                name: true,
                role: true,
              },
            },
          },
        },
      },
    });

    if (!task) {
      return res.status(404).json({ message: 'Tugas tidak ditemukan' });
    }

    return res.status(200).json({
      data: {
        ...formatTask(task),
        reviews: task.reviews,
      },
    });
  } catch (err) {
    console.error('getTaskById error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

/** POST /api/v1/tasks */
export async function createTask(req: Request, res: Response) {
  try {
    const { storyId, userStoryId, title, description, priority, deadline, division, assigneeId } =
      req.body ?? {};

    const resolvedStoryId =
      typeof storyId === 'string' && storyId.trim()
        ? storyId.trim()
        : typeof userStoryId === 'string'
          ? userStoryId.trim()
          : '';

    if (
      !resolvedStoryId ||
      typeof title !== 'string' ||
      !title.trim() ||
      typeof deadline !== 'string' ||
      !deadline.trim() ||
      typeof division !== 'string' ||
      !division.trim() ||
      typeof assigneeId !== 'string' ||
      !assigneeId.trim()
    ) {
      return res.status(400).json({
        message: 'Field storyId, title, deadline, division, dan assigneeId wajib diisi',
      });
    }

    const normalizedDivision = division.trim().toUpperCase() as Division;
    if (!VALID_DIVISIONS.includes(normalizedDivision)) {
      return res.status(400).json({
        message: `Division harus salah satu dari: ${VALID_DIVISIONS.join(', ')}`,
      });
    }

    let normalizedPriority: Priority = 'MEDIUM';
    if (priority !== undefined && priority !== null && String(priority).trim() !== '') {
      normalizedPriority = String(priority).trim().toUpperCase() as Priority;
      if (!VALID_PRIORITIES.includes(normalizedPriority)) {
        return res.status(400).json({
          message: `Priority harus salah satu dari: ${VALID_PRIORITIES.join(', ')}`,
        });
      }
    }

    const deadlineDate = new Date(deadline);
    if (Number.isNaN(deadlineDate.getTime())) {
      return res.status(400).json({ message: 'Format deadline tidak valid' });
    }

    const story = await prisma.userStory.findUnique({
      where: { id: resolvedStoryId },
    });
    if (!story) {
      return res.status(404).json({ message: 'User Story induk tidak ditemukan' });
    }

    if (deadlineDate > story.deadline) {
      return res.status(400).json({
        message: `Deadline sub-tugas tidak boleh melebihi deadline User Story induk (${story.deadline.toISOString()})`,
      });
    }

    if (deadlineDate < new Date()) {
      return res.status(400).json({
        message: 'Deadline tugas tidak boleh berada di masa lalu',
      });
    }

    const assignee = await prisma.user.findUnique({
      where: { id: assigneeId.trim() },
      select: { id: true, name: true, division: true },
    });
    if (!assignee) {
      return res.status(404).json({ message: 'Assignee tidak ditemukan' });
    }
    if (assignee.division !== normalizedDivision) {
      return res.status(400).json({
        message: `Divisi assignee (${assignee.division}) tidak sesuai dengan divisi tugas (${normalizedDivision})`,
      });
    }

    const newTask = await prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          title: title.trim(),
          description:
            typeof description === 'string' && description.trim() ? description.trim() : null,
          status: 'TODO',
          priority: normalizedPriority,
          deadline: deadlineDate,
          division: normalizedDivision,
          userStoryId: story.id,
          assigneeId: assignee.id,
        },
      });

      await tx.activityLog.create({
        data: {
          taskId: created.id,
          userId: req.user!.id,
          message: `Tugas dibuat dan ditugaskan kepada ${assignee.name}`,
        },
      });

      return tx.task.findUniqueOrThrow({
        where: { id: created.id },
        include: taskInclude,
      });
    });

    const formatted = formatTask(newTask);
    emitTaskStatusUpdated({ ...formatted, taskId: formatted.id });

    return res.status(201).json({
      message: 'Tugas berhasil dibuat',
      data: formatted,
    });
  } catch (err) {
    console.error('createTask error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

/** PATCH /api/v1/tasks/:id/status */
export async function updateTaskStatus(req: Request, res: Response) {
  try {
    const rawId = String(req.params.id ?? '');
    const rawStatus = req.body?.status;

    if (typeof rawStatus !== 'string' || !rawStatus.trim()) {
      return res.status(400).json({
        message: `Status wajib diisi (${VALID_STATUSES.join(', ')})`,
      });
    }

    const nextStatus = rawStatus.trim().toUpperCase() as TaskStatus;
    if (!VALID_STATUSES.includes(nextStatus)) {
      return res.status(400).json({
        message: `Status harus salah satu dari: ${VALID_STATUSES.join(', ')}`,
      });
    }

    const existingTask = await prisma.task.findUnique({
      where: findTaskWhere(rawId),
      include: taskInclude,
    });
    if (!existingTask) {
      return res.status(404).json({ message: 'Tugas tidak ditemukan' });
    }

    const actor = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, name: true, role: true },
    });
    if (!actor) {
      return res.status(401).json({ message: 'Pengguna tidak ditemukan' });
    }

    if (actor.role === 'STAFF') {
      if (existingTask.assigneeId !== actor.id) {
        return res.status(403).json({
          message: 'Anda hanya diizinkan mengubah status tugas milik Anda sendiri',
        });
      }
      if (nextStatus === 'DONE') {
        return res.status(403).json({
          message: 'Tugas berstatus REVIEW wajib diverifikasi oleh Staff Ahli sebelum dinyatakan DONE',
        });
      }
    }

    if (existingTask.status === 'TODO' && (nextStatus === 'REVIEW' || nextStatus === 'DONE')) {
      return res.status(400).json({
        message: `Tugas tidak boleh melompat dari TODO langsung ke ${nextStatus} tanpa melalui IN_PROGRESS`,
      });
    }

    if (existingTask.status === nextStatus) {
      return res.status(200).json({
        message: 'Status tugas tidak berubah',
        data: formatTask(existingTask),
      });
    }

    const updatedTask = await prisma.$transaction(async (tx) => {
      await tx.task.update({
        where: { id: existingTask.id },
        data: { status: nextStatus },
      });

      await tx.activityLog.create({
        data: {
          taskId: existingTask.id,
          userId: actor.id,
          message: `Status tugas diubah menjadi ${nextStatus} oleh ${actor.name}`,
        },
      });

      return tx.task.findUniqueOrThrow({
        where: { id: existingTask.id },
        include: taskInclude,
      });
    });

    const formatted = formatTask(updatedTask);
    emitTaskStatusUpdated({
      taskId: updatedTask.id,
      status: updatedTask.status,
      updatedBy: actor.name,
      updatedAt: updatedTask.updatedAt,
    });

    return res.status(200).json({
      message: 'Status tugas berhasil diperbarui',
      data: formatted,
    });
  } catch (err) {
    console.error('updateTaskStatus error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

/** POST /api/v1/tasks/:id/logs */
export async function addTaskLog(req: Request, res: Response) {
  try {
    const rawId = String(req.params.id ?? '');
    const rawMessage = req.body?.message;

    if (typeof rawMessage !== 'string' || rawMessage.trim().length < 3) {
      return res.status(400).json({
        message: 'Pesan log wajib diisi minimal 3 karakter',
      });
    }

    const task = await prisma.task.findUnique({
      where: findTaskWhere(rawId),
      select: { id: true, assigneeId: true },
    });
    if (!task) {
      return res.status(404).json({ message: 'Tugas tidak ditemukan' });
    }

    if (req.user!.role === 'STAFF' && task.assigneeId !== req.user!.id) {
      return res.status(403).json({
        message: 'Anda hanya diizinkan menambahkan log pada tugas milik Anda sendiri',
      });
    }

    const log = await prisma.activityLog.create({
      data: {
        taskId: task.id,
        userId: req.user!.id,
        message: rawMessage.trim(),
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            role: true,
          },
        },
      },
    });

    return res.status(201).json({
      message: 'Log aktivitas berhasil dicatat',
      data: log,
    });
  } catch (err) {
    console.error('addTaskLog error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}
