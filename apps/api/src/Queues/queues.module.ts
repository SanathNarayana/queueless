
import { Module } from '@nestjs/common';

import { QueuesController } from './queues.controller.js';
import { QueuesService } from './queues.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StaffGuard } from './staff.guard.js';

@Module({
  imports: [PrismaModule],
  controllers: [QueuesController],
  providers: [QueuesService, StaffGuard],
})
export class QueuesModule {}
