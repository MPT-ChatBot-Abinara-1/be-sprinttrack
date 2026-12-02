import type { Request, Response } from 'express';
import { prisma } from '../prisma.js';

/** GET /api/v1/stories?sprintId= */
export async function getStories(req: Request, res: Response) {
  try {
    const rawSprintId = typeof req.query.sprintId === 'string' ? req.query.sprintId.trim() : '';

    const stories = await prisma.userStory.findMany({
      where: rawSprintId ? { sprintId: rawSprintId } : undefined,
      orderBy: { deadline: 'asc' },
      include: {
        sprint: {
          select: { id: true, name: true, startDate: true, endDate: true, isActive: true },
        },
        tasks: {
          orderBy: { code: 'asc' },
          select: { id: true, code: true, title: true, status: true, priority: true, deadline: true },
        },
      },
    });

    return res.status(200).json({ data: stories });
  } catch (err) {
    console.error('getStories error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

/** GET /api/v1/stories/:id */
export async function getStoryById(req: Request, res: Response) {
  try {
    const id = String(req.params.id ?? '').trim();
    const story = await prisma.userStory.findUnique({
      where: { id },
      include: {
        sprint: {
          select: { id: true, name: true, startDate: true, endDate: true, isActive: true },
        },
        tasks: {
          orderBy: { code: 'asc' },
          include: {
            assignee: {
              select: { id: true, name: true, email: true, phone: true, role: true },
            },
          },
        },
      },
    });

    if (!story) {
      return res.status(404).json({ message: 'User Story tidak ditemukan' });
    }

    return res.status(200).json({ data: story });
  } catch (err) {
    console.error('getStoryById error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

/** POST /api/v1/stories */
export async function createStory(req: Request, res: Response) {
  try {
    const { sprintId, title, description, deadline } = req.body ?? {};

    if (typeof title !== 'string' || !title.trim() || typeof deadline !== 'string' || !deadline.trim()) {
      return res.status(400).json({ message: 'Field title dan deadline wajib diisi' });
    }

    const deadlineDate = new Date(deadline);
    if (Number.isNaN(deadlineDate.getTime())) {
      return res.status(400).json({ message: 'Format deadline tidak valid' });
    }

    const targetSprintId = typeof sprintId === 'string' && sprintId.trim() ? sprintId.trim() : null;
    const sprint = targetSprintId
      ? await prisma.sprint.findUnique({ where: { id: targetSprintId } })
      : await prisma.sprint.findFirst({ where: { isActive: true }, orderBy: { startDate: 'desc' } });

    if (!sprint) {
      return res.status(404).json({ message: 'Sprint induk tidak ditemukan' });
    }

    if (deadlineDate > sprint.endDate) {
      return res.status(400).json({
        message: `Deadline User Story tidak boleh melebihi tanggal akhir Sprint induk (${sprint.endDate.toISOString()})`,
      });
    }

    if (deadlineDate < new Date()) {
      return res.status(400).json({
        message: 'Deadline User Story tidak boleh berada di masa lalu',
      });
    }

    const story = await prisma.userStory.create({
      data: {
        title: title.trim(),
        description:
          typeof description === 'string' && description.trim() ? description.trim() : null,
        deadline: deadlineDate,
        sprintId: sprint.id,
      },
      include: {
        sprint: {
          select: { id: true, name: true, startDate: true, endDate: true, isActive: true },
        },
      },
    });

    return res.status(201).json({
      message: 'User Story berhasil dibuat',
      data: story,
    });
  } catch (err) {
    console.error('createStory error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}
