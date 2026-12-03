
import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import { QueuesService } from './queues.service.js';
import { StaffGuard } from './staff.guard.js';

@Controller('queues')
export class QueuesController {
  constructor(
    private readonly queuesService: QueuesService,
  ) {}

  // Customer: Get available queues.
  @Get()
  getQueues() {
    return this.queuesService.getQueues();
  }

  // Staff: Retrieve waiting and called tickets.
  @UseGuards(StaffGuard)
  @Get(':id/staff')
  getStaffQueue(@Param('id') id: string) {
    return this.queuesService.getStaffQueue(id);
  }

  // Customer: Join a queue.
  @Post(':id/join')
  joinQueue(@Param('id') id: string) {
    return this.queuesService.joinQueue(id);
  }

  // Customer: Retrieve a saved ticket.
  @Get(':id/tickets/:ticketId')
  getTicket(
    @Param('id') id: string,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ) {
    return this.queuesService.getTicket(id, ticketId);
  }

  // Customer: Cancel a waiting ticket.
  @Post(':id/tickets/:ticketId/cancel')
  cancelTicket(
    @Param('id') id: string,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ) {
    return this.queuesService.cancelTicket(id, ticketId);
  }

  // Staff: Call next waiting customer.
  @UseGuards(StaffGuard)
  @Post(':id/call-next')
  callNext(@Param('id') id: string) {
    return this.queuesService.callNext(id);
  }

  // Staff: Mark a called customer as served.
  @UseGuards(StaffGuard)
  @Post(':id/tickets/:ticketId/serve')
  serveTicket(
    @Param('id') id: string,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ) {
    return this.queuesService.serveTicket(id, ticketId);
  }
}
