import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { config } from '../config.js';
import { normalizePhone } from '../utils/phone.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = ['GM', 'STAFF_AHLI', 'STAFF'] as const;
const DIVISIONS = ['MEKANIK', 'ELEKTRIK', 'PEMROGRAMAN'] as const;

const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  division: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export async function register(req: Request, res: Response) {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ message: 'Payload registrasi tidak valid' });
    }
    const { name, email, password, phone, role, division } = req.body;

    if (![name, email, password, phone, role, division].every((v) => typeof v === 'string' && v.trim())) {
      return res
        .status(400)
        .json({ message: 'Field name, email, password, phone, role, dan division wajib diisi' });
    }
    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      return res.status(400).json({ message: 'Panjang nama harus antara 2 hingga 100 karakter' });
    }
    const trimmedEmail = email.trim();
    if (trimmedEmail.length > 254 || !EMAIL_REGEX.test(trimmedEmail)) {
      return res.status(400).json({ message: 'Format email tidak valid' });
    }
    if (password.length < 6 || password.length > 128) {
      return res
        .status(400)
        .json({ message: 'Panjang password harus antara 6 hingga 128 karakter' });
    }
    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) {
      return res
        .status(400)
        .json({ message: 'Format nomor WhatsApp tidak valid (gunakan format 62xxxxxxxxxxx)' });
    }
    if (!ROLES.includes(role)) {
      return res.status(400).json({ message: `Role harus salah satu dari: ${ROLES.join(', ')}` });
    }
    if (!DIVISIONS.includes(division)) {
      return res
        .status(400)
        .json({ message: `Division harus salah satu dari: ${DIVISIONS.join(', ')}` });
    }

    const normalizedEmail = trimmedEmail.toLowerCase();

    const existing = await prisma.user.findFirst({
      where: { OR: [{ email: normalizedEmail }, { phone: normalizedPhone }] },
      select: { id: true },
    });
    if (existing) {
      return res.status(409).json({ message: 'Email atau nomor WhatsApp sudah terdaftar' });
    }

    const hashed = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: {
        name: trimmedName,
        email: normalizedEmail,
        password: hashed,
        phone: normalizedPhone,
        role,
        division,
      },
      select: publicUserSelect,
    });

    return res.status(201).json({ message: 'Registrasi berhasil', data: user });
  } catch (err) {
    // Race condition pada unique constraint
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return res.status(409).json({ message: 'Email atau nomor WhatsApp sudah terdaftar' });
    }
    console.error('register error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

export async function login(req: Request, res: Response) {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ message: 'Payload login tidak valid' });
    }
    const { email, password } = req.body;
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({ message: 'Email dan password wajib diisi' });
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail.length > 254 || !EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({ message: 'Format email tidak valid' });
    }
    if (password.length > 128) {
      return res.status(400).json({ message: 'Panjang password melebihi batas maksimum' });
    }

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: 'Kredensial login tidak valid' });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, division: user.division },
      config.jwtSecret,
      { expiresIn: '7d' },
    );

    return res.status(200).json({
      message: 'Login berhasil',
      data: {
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          division: user.division,
        },
      },
    });
  } catch (err) {
    console.error('login error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}

export async function me(req: Request, res: Response) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        ...publicUserSelect,
        tasks: {
          where: { status: { not: 'DONE' } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!user) {
      return res.status(404).json({ message: 'Pengguna tidak ditemukan' });
    }
    return res.status(200).json({ data: user });
  } catch (err) {
    console.error('me error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  }
}
