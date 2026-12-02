import type { Request, Response } from 'express';
import { Division } from '@prisma/client';
import { prisma } from '../prisma.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BURNDOWN_CACHE_TTL_MS = 60 * 1000;
const DIVISIONS: Division[] = ['MEKANIK', 'ELEKTRIK', 'PEMROGRAMAN'];

interface BurndownPoint {
  day: string;
  date: string;
  ideal: number;
  actual: number | null;
}

const burndownCache = new Map<string, { expiresAt: number; data: BurndownPoint[] }>();

/** Konversi Date ke string tanggal kalender YYYY-MM-DD pada zona waktu WIB (UTC+7). */
function toWibDateKey(date: Date): string {
  const wib = new Date(date.getTime() + WIB_OFFSET_MS);
  return wib.toISOString().slice(0, 10);
}

/** Hitung awal hari (00:00:00.000 WIB) dalam UTC Date dari dateKey YYYY-MM-DD. */
function wibDayStart(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000+07:00`);
}

/** Hitung akhir hari (23:59:59.999 WIB) dalam UTC Date dari dateKey YYYY-MM-DD. */
function wibDayEnd(dateKey: string): Date {
  return new Date(`${dateKey}T23:59:59.999+07:00`);
}

function differenceInWibDays(end: Date, start: Date): number {
  const startMs = wibDayStart(toWibDateKey(start)).getTime();
  const endMs = wibDayStart(toWibDateKey(end)).getTime();
  return Math.round((endMs - startMs) / MS_PER_DAY);
}

/** GET /api/v1/sprints/active */
export async function getActiveSprint(_req: Request, res: Response) {
  try {
    const sprint = await prisma.sprint.findFirst({
      where: { isActive: true },
      orderBy: { startDate: 'desc' },
      include: {
        userStories: {
          include: {
            _count: { select: { tasks: true } },
          },
        },
      },
    });

    if (!sprint) {
      return res.status(404).json({ message: 'Tidak ada sprint aktif saat ini' });
    }

    const totalUserStories = sprint.userStories.length;
    const totalTasks = sprint.userStories.reduce((acc, s) => acc + s._count.tasks, 0);

    return res.status(200).json({
      data: {
        id: sprint.id,
        name: sprint.name,
        startDate: sprint.startDate,
        endDate: sprint.endDate,
        isActive: sprint.isActive,
        totalUserStories,
        totalTasks,
        userStories: sprint.userStories,
      },
    });
  } catch (err) {
    console.error('getActiveSprint error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

/** GET /api/v1/sprints/:id/burndown */
export async function getSprintBurndown(req: Request, res: Response) {
  try {
    const sprintId = String(req.params.id ?? '').trim();
    const sprint = await prisma.sprint.findUnique({ where: { id: sprintId } });

    if (!sprint) {
      return res.status(404).json({ message: 'Sprint tidak ditemukan' });
    }

    const cached = burndownCache.get(sprint.id);
    if (cached && cached.expiresAt > Date.now()) {
      return res.status(200).json({ data: cached.data, cached: true });
    }

    const tasks = await prisma.task.findMany({
      where: { userStory: { sprintId: sprint.id } },
      select: {
        id: true,
        status: true,
        updatedAt: true,
        reviews: {
          where: { decision: 'APPROVED' },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    });

    const totalScope = tasks.length;
    const totalDays = Math.max(1, differenceInWibDays(sprint.endDate, sprint.startDate) + 1);
    const startKey = toWibDateKey(sprint.startDate);
    const startDayMs = wibDayStart(startKey).getTime();
    const todayEndMs = wibDayEnd(toWibDateKey(new Date())).getTime();

    const completedDatesMs = tasks
      .filter((t) => t.status === 'DONE')
      .map((t) => (t.reviews[0]?.createdAt ?? t.updatedAt).getTime());

    const points: BurndownPoint[] = [];
    for (let i = 0; i < totalDays; i++) {
      const currentDayStart = new Date(startDayMs + i * MS_PER_DAY);
      const dateKey = toWibDateKey(currentDayStart);
      const currentDayEndMs = wibDayEnd(dateKey).getTime();

      const ideal = Number(Math.max(0, totalScope - (totalScope / totalDays) * i).toFixed(2));
      let actual: number | null = null;

      if (currentDayEndMs <= todayEndMs) {
        const completedUntilDay = completedDatesMs.filter((ms) => ms <= currentDayEndMs).length;
        actual = Math.max(0, totalScope - completedUntilDay);
      }

      points.push({
        day: `Hari ${i + 1}`,
        date: dateKey,
        ideal,
        actual,
      });
    }

    burndownCache.set(sprint.id, {
      expiresAt: Date.now() + BURNDOWN_CACHE_TTL_MS,
      data: points,
    });

    return res.status(200).json({ data: points, cached: false });
  } catch (err) {
    console.error('getSprintBurndown error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

/** GET /api/v1/sprints/:id/report */
export async function getSprintReport(req: Request, res: Response) {
  try {
    const sprintId = String(req.params.id ?? '').trim();
    const sprint = await prisma.sprint.findUnique({ where: { id: sprintId } });

    if (!sprint) {
      return res.status(404).json({ message: 'Sprint tidak ditemukan' });
    }

    const tasks = await prisma.task.findMany({
      where: { userStory: { sprintId: sprint.id } },
      include: {
        assignee: { select: { id: true, name: true, division: true } },
        activityLogs: {
          orderBy: { createdAt: 'asc' },
          select: { message: true, createdAt: true },
        },
        reviews: {
          orderBy: { createdAt: 'asc' },
          select: { decision: true, revisionNote: true, createdAt: true },
        },
      },
    });

    const totalTasks = tasks.length;
    const doneTasks = tasks.filter((t) => t.status === 'DONE');
    const totalDone = doneTasks.length;
    const totalPending = totalTasks - totalDone;
    const completionRate =
      totalTasks > 0 ? Number(((totalDone / totalTasks) * 100).toFixed(2)) : 0;
    const kpiTargetMet = completionRate >= 80;

    // Hitung rata-rata waktu dari status REVIEW hingga DONE (dalam jam)
    const reviewDurationsHours: number[] = [];
    for (const task of doneTasks) {
      const reviewLog = task.activityLogs.find((l) =>
        /\bREVIEW\b/i.test(l.message),
      );
      const approvedReview = task.reviews.find((r) => r.decision === 'APPROVED');
      const doneTime = approvedReview?.createdAt ?? task.updatedAt;

      if (reviewLog && doneTime >= reviewLog.createdAt) {
        const hours = (doneTime.getTime() - reviewLog.createdAt.getTime()) / (1000 * 60 * 60);
        reviewDurationsHours.push(hours);
      }
    }

    const averageReviewTime =
      reviewDurationsHours.length > 0
        ? Number(
            (
              reviewDurationsHours.reduce((sum, h) => sum + h, 0) / reviewDurationsHours.length
            ).toFixed(2),
          )
        : 0;

    const divisions = DIVISIONS.map((division) => {
      const divTasks = tasks.filter((t) => t.division === division);
      const divDone = divTasks.filter((t) => t.status === 'DONE').length;
      const divTotal = divTasks.length;
      const divRate = divTotal > 0 ? Number(((divDone / divTotal) * 100).toFixed(2)) : 0;

      const blockers = divTasks.flatMap((t) => {
        const logBlockers = t.activityLogs
          .filter((l) => /blocker|kendala|terkendala|hambatan/i.test(l.message))
          .map((l) => ({
            taskCode: `T-${t.code}`,
            taskTitle: t.title,
            message: l.message,
            createdAt: l.createdAt,
          }));
        const rejectBlockers = t.reviews
          .filter((r) => r.decision === 'REJECTED' && r.revisionNote)
          .map((r) => ({
            taskCode: `T-${t.code}`,
            taskTitle: t.title,
            message: `Revisi: ${r.revisionNote}`,
            createdAt: r.createdAt,
          }));
        return [...logBlockers, ...rejectBlockers];
      });

      return {
        division,
        totalTasks: divTotal,
        totalDone: divDone,
        totalPending: divTotal - divDone,
        completionRate: divRate,
        blockers,
      };
    });

    return res.status(200).json({
      data: {
        sprint: {
          id: sprint.id,
          name: sprint.name,
          startDate: sprint.startDate,
          endDate: sprint.endDate,
          isActive: sprint.isActive,
        },
        summary: {
          totalTasks,
          totalDone,
          totalPending,
          completionRate,
          kpiTargetMet,
          averageReviewTime,
          reviewTargetMet: averageReviewTime < 24,
        },
        divisions,
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error('getSprintReport error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}
