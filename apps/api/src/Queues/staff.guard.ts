
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import { timingSafeEqual } from 'node:crypto';

@Injectable()
export class StaffGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expectedKey = process.env.STAFF_API_KEY;

    if (!expectedKey) {
      throw new ServiceUnavailableException(
        'Staff access is not configured',
      );
    }

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
    }>();

    const suppliedKey = request.headers['x-staff-key'];

    if (typeof suppliedKey !== 'string') {
      throw new UnauthorizedException('Invalid staff key');
    }

    const expected = Buffer.from(expectedKey);
    const supplied = Buffer.from(suppliedKey);

    if (
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    ) {
      throw new UnauthorizedException('Invalid staff key');
    }

    return true;
  }
}
