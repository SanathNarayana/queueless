
import {
  Controller,
  Get,
  Header,
  Req,
  Res,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import type { Request, Response } from 'express';
import { GuestSessionService, type GuestRequest } from '../guest/guest-session.service.js';
import { GuestSessionGuard } from '../guest/guest-session.guard.js';
import { GuestCsrfGuard } from '../guest/guest-csrf.guard.js';

import { QueuesService } from './queues.service.js';
import { StaffGuard } from './staff.guard.js';
import { StaffCsrfGuard } from '../staff/staff.guards.js';
import type { StaffRequest } from '../staff/staff-auth.service.js';

@Controller('queues')
export class QueuesController {
  constructor(
    private readonly queuesService: QueuesService,
    private readonly guestSessions: GuestSessionService,
  ) {}

  // Customer: Get available queues.
  @Get()
  getQueues() {
    return this.queuesService.getQueues();
  }

  // Staff: Retrieve waiting and called tickets.
  @UseGuards(StaffGuard)
  @Get(':id/staff')
  getStaffQueue(@Param('id') id: string, @Req() request: StaffRequest) {
    return this.queuesService.getStaffQueue(id, request.staffSessionId);
  }

  // Customer: Join a queue.
  @UseGuards(GuestCsrfGuard)
  @Header('Cache-Control', 'no-store')
  @Post(':id/join')
  async joinQueue(@Param('id') id: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const ownerId = await this.guestSessions.forJoin(request, response);
    return this.queuesService.joinQueue(id, ownerId);
  }

  // Customer: Retrieve a saved ticket.
  @UseGuards(GuestSessionGuard)
  @Header('Cache-Control', 'no-store')
  @Get(':id/tickets/:ticketId')
  getTicket(
    @Req() request: GuestRequest,
    @Param('id') id: string,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ) {
    return this.queuesService.getTicket(id, ticketId, request.guestSessionId);
  }

  // Customer: Cancel a waiting ticket.
  @UseGuards(GuestCsrfGuard, GuestSessionGuard)
  @Header('Cache-Control', 'no-store')
  @Post(':id/tickets/:ticketId/cancel')
  cancelTicket(
    @Req() request: GuestRequest,
    @Param('id') id: string,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ) {
    return this.queuesService.cancelTicket(id, ticketId, request.guestSessionId);
  }

  // Staff: Call next waiting customer.
  @UseGuards(StaffGuard, StaffCsrfGuard)
  @Post(':id/call-next')
  callNext(@Param('id') id: string, @Req() request: StaffRequest) {
    return this.queuesService.callNext(id, request.staffSessionId);
  }

  // Staff: Mark a called customer as served.
  @UseGuards(StaffGuard, StaffCsrfGuard)
  @Post(':id/tickets/:ticketId/serve')
  serveTicket(
    @Req() request: StaffRequest,
    @Param('id') id: string,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ) {
    return this.queuesService.serveTicket(id, ticketId, request.staffSessionId);
  }
}
