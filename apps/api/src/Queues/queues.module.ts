
import { Module } from '@nestjs/common';

import { QueuesController } from './queues.controller.js';
import { QueuesService } from './queues.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { GuestSessionService } from '../guest/guest-session.service.js';
import { GuestSessionGuard } from '../guest/guest-session.guard.js';
import { GuestCsrfGuard } from '../guest/guest-csrf.guard.js';

@Module({
  imports: [PrismaModule, StaffModule],
  controllers: [QueuesController],
  providers: [QueuesService, GuestSessionService, GuestSessionGuard, GuestCsrfGuard],
})
export class QueuesModule {}
