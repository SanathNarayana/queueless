
import {
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

import { StaffGuard } from './staff.guard.js';

import { QueuesService } from './queues.service.js';

@Controller('queues')
export class QueuesController {
  constructor(
    private readonly queuesService: QueuesService,
  ) {}

  // GET /queues
  @Get()
  getQueues() {
    return this.queuesService.getQueues();
  }

  // GET /queues/:id/staff
  @Get(':id/staff')
  @UseGuards(StaffGuard)
  getStaffQueue(@Param('id') id: string) {
    return this.queuesService.getStaffQueue(id);
  }

  // POST /queues/:id/join
  @Post(':id/join')
  joinQueue(@Param('id') id: string) {
    return this.queuesService.joinQueue(id);
  }

  // GET /queues/:id/tickets/:ticketId
  @Get(':id/tickets/:ticketId')
  getTicket(
    @Param('id') id: string,
    @Param('ticketId') ticketId: string,
  ) {
    return this.queuesService.getTicket(id, ticketId);
  }

  // POST /queues/:id/tickets/:ticketId/cancel
  @Post(':id/tickets/:ticketId/cancel')
  cancelTicket(
    @Param('id') id: string,
    @Param('ticketId') ticketId: string,
  ) {
    return this.queuesService.cancelTicket(id, ticketId);
  }
}
