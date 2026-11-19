
import {
  Controller,
  Get,
  Post,
  Param,
} from '@nestjs/common';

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

  // POST /queues/:id/join
  @Post(':id/join')
  joinQueue(@Param('id') id: string) {
    return this.queuesService.joinQueue(id);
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
