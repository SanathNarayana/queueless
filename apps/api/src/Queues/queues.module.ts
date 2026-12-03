
import { Module } from '@nestjs/common';

import { QueuesController } from './queues.controller.js';
import { QueuesService } from './queues.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StaffGuard } from './staff.guard.js';
import { GuestSessionService } from '../guest/guest-session.service.js';
import { GuestSessionGuard } from '../guest/guest-session.guard.js';
import { GuestCsrfGuard } from '../guest/guest-csrf.guard.js';

@Module({
  imports: [PrismaModule],
  controllers: [QueuesController],
  providers: [QueuesService, StaffGuard, GuestSessionService, GuestSessionGuard, GuestCsrfGuard],
})
export class QueuesModule {}
