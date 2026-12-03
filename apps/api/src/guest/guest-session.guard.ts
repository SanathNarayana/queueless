import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { GuestSessionService, type GuestRequest } from './guest-session.service.js';

@Injectable()
export class GuestSessionGuard implements CanActivate {
  constructor(private readonly sessions: GuestSessionService) {}

  async canActivate(context: ExecutionContext) {
    context.switchToHttp().getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Cache-Control', 'no-store');
    const request = context.switchToHttp().getRequest<GuestRequest>();
    request.guestSessionId = await this.sessions.require(request);
    return true;
  }
}
