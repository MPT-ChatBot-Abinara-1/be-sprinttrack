import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient, Division, Role } from '@prisma/client';

const prisma = new PrismaClient();

const DAY = 24 * 60 * 60 * 1000;
const SEED_PASSWORD = process.env.SEED_PASSWORD || 'abinara123';

async function main() {
  const password = await bcrypt.hash(SEED_PASSWORD, 10);

  const accounts: { name: string; email: string; phone: string; role: Role; division: Division }[] = [
    { name: 'General Manager', email: 'gm@abinara.its.ac.id', phone: '6281000000001', role: 'GM', division: 'PEMROGRAMAN' },
    { name: 'Staff Ahli Abinara', email: 'ahli@abinara.its.ac.id', phone: '6281000000002', role: 'STAFF_AHLI', division: 'PEMROGRAMAN' },
    { name: 'Staff Mekanik', email: 'mekanik@abinara.its.ac.id', phone: '6281000000003', role: 'STAFF', division: 'MEKANIK' },
    { name: 'Staff Elektrik', email: 'elektrik@abinara.its.ac.id', phone: '6281000000004', role: 'STAFF', division: 'ELEKTRIK' },
    { name: 'Staff Pemrograman', email: 'program@abinara.its.ac.id', phone: '6281000000005', role: 'STAFF', division: 'PEMROGRAMAN' },
  ];

  const users: Record<string, { id: string }> = {};
  for (const a of accounts) {
    users[a.email] = await prisma.user.upsert({
      where: { email: a.email },
      update: {},
      create: { ...a, password },
      select: { id: true },
    });
  }

  const existing = await prisma.sprint.findFirst({ where: { name: 'Sprint 1 Abinara' } });
  if (existing) {
    console.log('Sprint 1 Abinara sudah ada, seed sprint dilewati.');
    return;
  }

  const now = Date.now();
  await prisma.sprint.create({
    data: {
      name: 'Sprint 1 Abinara',
      startDate: new Date(now),
      endDate: new Date(now + 7 * DAY),
      isActive: true,
      userStories: {
        create: [
          {
            title: 'Rangka dan penggerak robot',
            description: 'Desain dan perakitan sasis serta sistem penggerak.',
            deadline: new Date(now + 5 * DAY),
            tasks: {
              create: [
                {
                  title: 'Desain rangka di CAD',
                  division: 'MEKANIK',
                  priority: 'HIGH',
                  deadline: new Date(now + 3 * DAY),
                  assigneeId: users['mekanik@abinara.its.ac.id'].id,
                },
                {
                  title: 'Rangkai driver motor',
                  division: 'ELEKTRIK',
                  priority: 'MEDIUM',
                  deadline: new Date(now + 4 * DAY),
                  assigneeId: users['elektrik@abinara.its.ac.id'].id,
                },
              ],
            },
          },
          {
            title: 'Kontrol dan navigasi',
            description: 'Firmware kontrol dasar dan integrasi sensor.',
            deadline: new Date(now + 7 * DAY),
            tasks: {
              create: [
                {
                  title: 'Implementasi PID kontrol motor',
                  division: 'PEMROGRAMAN',
                  priority: 'CRITICAL',
                  deadline: new Date(now + 6 * DAY),
                  assigneeId: users['program@abinara.its.ac.id'].id,
                },
                {
                  title: 'Pembacaan data sensor',
                  division: 'PEMROGRAMAN',
                  priority: 'MEDIUM',
                  deadline: new Date(now + 6 * DAY),
                  assigneeId: users['program@abinara.its.ac.id'].id,
                },
              ],
            },
          },
        ],
      },
    },
  });

  console.log(`Seed selesai. Password akun seed: ${SEED_PASSWORD}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
