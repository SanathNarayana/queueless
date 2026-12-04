import { AnalyticsService } from './analytics.service.js';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StaffGuard } from '../Queues/staff.guard.js';
import { StaffAuthService } from './staff-auth.service.js';
import { StaffController } from './staff.controller.js';
import { AdminGuard, StaffCsrfGuard } from './staff.guards.js';
@Module({
  imports: [PrismaModule],
  controllers: [StaffController],
  providers: [
    AnalyticsService,
    StaffAuthService,
    StaffGuard,
    AdminGuard,
    StaffCsrfGuard,
  ],
  exports: [StaffAuthService, StaffGuard, StaffCsrfGuard],
})
export class StaffModule {}
