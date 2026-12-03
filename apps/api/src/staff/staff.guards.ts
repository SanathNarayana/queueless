import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { frontendOrigin } from '../guest/guest.config.js';
import { type StaffRequest } from './staff-auth.service.js';

@Injectable()
export class StaffCsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    context
      .switchToHttp()
      .getResponse<{ setHeader(name: string, value: string): void }>()
      .setHeader('Cache-Control', 'no-store');
    const request = context.switchToHttp().getRequest<StaffRequest>();
    if (
      request.headers.origin !== frontendOrigin() ||
      request.headers['x-queueless-csrf'] !== '1'
    )
      throw new ForbiddenException('Request origin or CSRF header is invalid');
    return true;
  }
}
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (
      context.switchToHttp().getRequest<StaffRequest>().staff?.role !== 'ADMIN'
    )
      throw new ForbiddenException('Administrator access required');
    return true;
  }
}
