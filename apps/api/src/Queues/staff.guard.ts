import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { StaffAuthService, type StaffRequest } from '../staff/staff-auth.service.js';

@Injectable()
export class StaffGuard implements CanActivate {
  constructor(private readonly auth: StaffAuthService) {}
  async canActivate(context: ExecutionContext) {
    context.switchToHttp().getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Cache-Control', 'no-store');
    const request = context.switchToHttp().getRequest<StaffRequest>();
    const session = await this.auth.require(request);
    request.staff = session.account;
    request.staffSessionId = session.id;
    return true;
  }
}
