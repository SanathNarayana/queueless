import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { guestCookieName, GUEST_SESSION_LIFETIME_MS } from './guest.config.js';

export interface GuestRequest extends Request {
  guestSessionId: string;
}

@Injectable()
export class GuestSessionService {
  constructor(private readonly prisma: PrismaService) {}

  private readToken(request: Request) {
    const name = guestCookieName() + '=';
    const matches = (request.headers.cookie ?? '').split(';')
      .map(value => value.trim()).filter(value => value.startsWith(name));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(name.length);
    // Reject malformed and ambiguous cookies before querying the database.
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  }

  async find(request: Request) {
    const token = this.readToken(request);
    if (!token) return null;
    return this.prisma.guestSession.findFirst({
      where: {
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
  }

  async require(request: Request) {
    const session = await this.find(request);
    if (!session) throw new UnauthorizedException('Guest session missing or expired');
    return session.id;
  }

  async forJoin(request: Request, response: Response) {
    const existing = await this.find(request);
    if (existing) return existing.id;
    // Never adopt a client-supplied token, session ID, or legacy ticket.
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + GUEST_SESSION_LIFETIME_MS);
    const session = await this.prisma.guestSession.create({
      data: { tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt },
      select: { id: true },
    });
    response.cookie(guestCookieName(), token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: GUEST_SESSION_LIFETIME_MS,
      expires: expiresAt,
    });
    return session.id;
  }
}
