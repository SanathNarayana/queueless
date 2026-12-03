import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  cookieOptions,
  digest,
  readStaffToken,
  STAFF_SESSION_MS,
  staffCookieName,
} from './staff.config.js';
import { hashPassword, verifyPassword } from './staff-password.js';

const publicAccount = {
  id: true,
  email: true,
  name: true,
  role: true,
  active: true,
} as const;
export type StaffIdentity = {
  id: string;
  email: string;
  name: string;
  role: 'STAFF' | 'ADMIN';
  active: boolean;
};
export interface StaffRequest extends Request {
  staff: StaffIdentity;
  staffSessionId: string;
}
function input(value: unknown, allowed: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !allowed.includes(k))
  )
    throw new BadRequestException('Invalid account fields');
  return value as Record<string, unknown>;
}
function email(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
  )
    throw new BadRequestException('Enter a valid email address');
  return value.trim().toLowerCase();
}
function name(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 100)
    throw new BadRequestException('Enter a name of at most 100 characters');
  return value.trim();
}
function role(value: unknown): 'STAFF' | 'ADMIN' {
  if (value !== 'STAFF' && value !== 'ADMIN')
    throw new BadRequestException('Invalid role');
  return value;
}

@Injectable()
export class StaffAuthService implements OnModuleInit {
  private dummyHash = '';
  constructor(private readonly prisma: PrismaService) {}
  async onModuleInit() {
    this.dummyHash = await hashPassword(randomBytes(32).toString('base64url'));
  }

  private async limit(key: string, maximum: number) {
    const rows = await this.prisma.$queryRaw<{ attempts: number }[]>`
      INSERT INTO "StaffLoginBucket" ("key", "attempts", "expiresAt")
      VALUES (${digest(key)}, 1, NOW() + INTERVAL '15 minutes')
      ON CONFLICT ("key") DO UPDATE SET
        "attempts" = CASE WHEN "StaffLoginBucket"."expiresAt" <= NOW() THEN 1 ELSE "StaffLoginBucket"."attempts" + 1 END,
        "expiresAt" = CASE WHEN "StaffLoginBucket"."expiresAt" <= NOW() THEN NOW() + INTERVAL '15 minutes' ELSE "StaffLoginBucket"."expiresAt" END
      RETURNING "attempts"`;
    if (rows[0].attempts > maximum)
      throw new HttpException('Too many login attempts. Try again later.', 429);
  }

  async login(body: unknown, request: Request, response: Response) {
    // Ignore forwarded-IP headers. A deployment proxy needs a deliberately configured trust policy.
    await this.limit('ip:' + (request.socket.remoteAddress ?? 'unknown'), 50);
    const data = input(body, ['email', 'password']);
    const identifier = email(data.email);
    await this.limit('email:' + identifier, 10);
    if (
      typeof data.password !== 'string' ||
      Buffer.byteLength(data.password) > 1024 ||
      !data.password.length
    )
      throw new UnauthorizedException('Invalid email or password');
    const account = await this.prisma.staffAccount.findUnique({
      where: { email: identifier },
    });
    const valid = await verifyPassword(
      account?.passwordHash ?? this.dummyHash,
      data.password,
    );
    if (!account || !account.active || !valid)
      throw new UnauthorizedException('Invalid email or password');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + STAFF_SESSION_MS);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "StaffAccount" WHERE "id" = ${account.id}::uuid FOR SHARE`;
      const current = await tx.staffAccount.findFirst({
        where: {
          id: account.id,
          active: true,
          passwordHash: account.passwordHash,
        },
        select: publicAccount,
      });
      if (!current)
        throw new UnauthorizedException('Invalid email or password');
      // Rotate the presented staff session, never adopt a supplied credential.
      const previous = readStaffToken(request);
      if (previous)
        await tx.staffSession.deleteMany({
          where: { tokenHash: digest(previous) },
        });
      await tx.staffSession.create({
        data: { accountId: account.id, tokenHash: digest(token), expiresAt },
      });
      return current;
    });
    response.cookie(staffCookieName(), token, {
      ...cookieOptions(),
      maxAge: STAFF_SESSION_MS,
      expires: expiresAt,
    });
    return result;
  }

  async require(request: Request) {
    const token = readStaffToken(request);
    if (!token)
      throw new UnauthorizedException('Staff session missing or expired');
    const session = await this.prisma.staffSession.findFirst({
      where: {
        tokenHash: digest(token),
        expiresAt: { gt: new Date() },
        account: { active: true },
      },
      select: { id: true, account: { select: publicAccount } },
    });
    if (!session)
      throw new UnauthorizedException('Staff session missing or expired');
    return session;
  }

  async logout(request: Request, response: Response) {
    const token = readStaffToken(request);
    if (token)
      await this.prisma.staffSession.deleteMany({
        where: { tokenHash: digest(token) },
      });
    response.clearCookie(staffCookieName(), cookieOptions());
    return { message: 'Logged out' };
  }

  // Used inside queue writes as well as by guards: never trust cached roles or client queue IDs.
  async authorize(
    tx: Prisma.TransactionClient,
    sessionId: string,
    queueSlug?: string,
    adminOnly = false,
  ) {
    const session = await tx.staffSession.findFirst({
      where: { id: sessionId, expiresAt: { gt: new Date() } },
    });
    if (!session)
      throw new UnauthorizedException('Staff session missing or expired');
    await tx.$queryRaw`SELECT "id" FROM "StaffAccount" WHERE "id" = ${session.accountId}::uuid FOR SHARE`;
    const current = await tx.staffSession.findFirst({
      where: {
        id: sessionId,
        expiresAt: { gt: new Date() },
        account: { active: true },
      },
      select: { account: { select: publicAccount } },
    });
    if (!current)
      throw new UnauthorizedException('Staff session missing or expired');
    if (adminOnly && current.account.role !== 'ADMIN')
      throw new ForbiddenException('Administrator access required');
    if (queueSlug && current.account.role !== 'ADMIN') {
      const assigned = await tx.staffQueueAssignment.findFirst({
        where: { accountId: current.account.id, queue: { slug: queueSlug } },
      });
      if (!assigned)
        throw new ForbiddenException('You do not have access to this queue');
    }
    return current.account;
  }

  queues(sessionId: string) {
    return this.prisma.$transaction(async (tx) => {
      const account = await this.authorize(tx, sessionId);
      const queues = await tx.queue.findMany({
        where:
          account.role === 'ADMIN'
            ? {}
            : { staffAssignments: { some: { accountId: account.id } } },
        orderBy: { name: 'asc' },
        select: { slug: true, name: true, status: true },
      });
      return queues.map((q) => ({
        id: q.slug,
        name: q.name,
        status: q.status.toLowerCase(),
      }));
    });
  }

  accounts() {
    return this.prisma.staffAccount.findMany({
      select: {
        ...publicAccount,
        assignments: {
          select: { queue: { select: { slug: true, name: true } } },
        },
      },
      orderBy: { email: 'asc' },
    });
  }

  async createAccount(body: unknown, sessionId: string) {
    const data = input(body, ['email', 'name', 'password', 'role']);
    const normalizedEmail = email(data.email),
      displayName = name(data.name),
      accountRole = role(data.role ?? 'STAFF');
    const passwordHash = await hashPassword(data.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.authorize(tx, sessionId, undefined, true);
        return tx.staffAccount.create({
          data: {
            email: normalizedEmail,
            name: displayName,
            role: accountRole,
            passwordHash,
          },
          select: publicAccount,
        });
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2002'
      )
        throw new ConflictException('Account already exists');
      throw error;
    }
  }

  async updateAccount(id: string, body: unknown, sessionId: string) {
    const data = input(body, ['name', 'password', 'role', 'active']);
    if (
      !Object.keys(data).length ||
      (data.active !== undefined && typeof data.active !== 'boolean')
    )
      throw new BadRequestException('Invalid account fields');
    const changes = {
      ...(data.name !== undefined ? { name: name(data.name) } : {}),
      ...(data.role !== undefined ? { role: role(data.role) } : {}),
      ...(data.active !== undefined ? { active: data.active as boolean } : {}),
      ...(data.password !== undefined
        ? { passwordHash: await hashPassword(data.password) }
        : {}),
    };
    return this.prisma.$transaction(async (tx) => {
      // Serialize admin mutations; a target lock also orders deactivation against queue writes/login.
      await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(230023)`;
      const admin = await this.authorize(tx, sessionId, undefined, true);
      if (
        id === admin.id &&
        (changes.active === false || (changes.role && changes.role !== 'ADMIN'))
      )
        throw new ConflictException(
          'You cannot deactivate or demote your own administrator account',
        );
      await tx.$queryRaw`SELECT "id" FROM "StaffAccount" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const previous = await tx.staffAccount.findUnique({
        where: { id },
        select: { role: true },
      });
      if (!previous) throw new NotFoundException('Account not found');
      const updated = await tx.staffAccount.update({
        where: { id },
        data: changes,
        select: publicAccount,
      });
      if (
        changes.passwordHash ||
        changes.active === false ||
        (changes.role && changes.role !== previous.role)
      )
        await tx.staffSession.deleteMany({ where: { accountId: id } });
      return updated;
    });
  }

  async assign(id: string, body: unknown, sessionId: string) {
    const data = input(body, ['queues']);
    if (
      !Array.isArray(data.queues) ||
      data.queues.length > 100 ||
      data.queues.some((q) => typeof q !== 'string' || q.length > 200)
    )
      throw new BadRequestException('Provide up to 100 queue slugs');
    const slugs = [...new Set(data.queues as string[])];
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(230023)`;
      await this.authorize(tx, sessionId, undefined, true);
      await tx.$queryRaw`SELECT "id" FROM "StaffAccount" WHERE "id" = ${id}::uuid FOR UPDATE`;
      if (!(await tx.staffAccount.findUnique({ where: { id } })))
        throw new NotFoundException('Account not found');
      const queues = await tx.queue.findMany({
        where: { slug: { in: slugs } },
        select: { id: true },
      });
      if (queues.length !== slugs.length)
        throw new BadRequestException('One or more queues do not exist');
      await tx.staffQueueAssignment.deleteMany({ where: { accountId: id } });
      await tx.staffQueueAssignment.createMany({
        data: queues.map((q) => ({ accountId: id, queueId: q.id })),
      });
      return { message: 'Queue assignments updated' };
    });
  }
}
