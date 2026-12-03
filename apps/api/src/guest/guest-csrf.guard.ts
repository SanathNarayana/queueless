import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { frontendOrigin } from './guest.config.js';

@Injectable()
export class GuestCsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Cache-Control', 'no-store');
    const request = context.switchToHttp().getRequest<Request>();
    // A cross-origin form cannot set this header; CORS only trusts the frontend.
    // Origin is mandatory: fail closed for absent, null, or untrusted origins.
    if (request.headers.origin !== frontendOrigin() || request.headers['x-queueless-csrf'] !== '1') {
      throw new ForbiddenException('Customer request origin or CSRF header is invalid');
    }
    return true;
  }
}
