import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AnalyticsService } from './analytics.service.js';
import { StaffGuard } from '../Queues/staff.guard.js';
import { AdminGuard, StaffCsrfGuard } from './staff.guards.js';
import { StaffAuthService, type StaffRequest } from './staff-auth.service.js';

@Controller('staff')
export class StaffController {
  constructor(
    private readonly auth: StaffAuthService,
    private readonly analytics: AnalyticsService,
  ) {}
  @Header('Cache-Control', 'no-store')
  @Post('login')
  @UseGuards(StaffCsrfGuard)
  login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.auth.login(body, request, response);
  }
  @Header('Cache-Control', 'no-store')
  @Post('logout')
  @UseGuards(StaffCsrfGuard)
  logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.auth.logout(request, response);
  }
  @Header('Cache-Control', 'no-store')
  @Get('me')
  @UseGuards(StaffGuard)
  me(@Req() request: StaffRequest) {
    return request.staff;
  }
  @Header('Cache-Control', 'no-store')
  @Get('queues')
  @UseGuards(StaffGuard)
  queues(@Req() request: StaffRequest) {
    return this.auth.queues(request.staffSessionId);
  }
  @Header('Cache-Control', 'no-store')
  @Get('analytics')
  @UseGuards(StaffGuard, AdminGuard)
  analyticsReport(
    @Query() query: Record<string, unknown>,
    @Req() request: StaffRequest,
  ) {
    return this.analytics.report(query, request.staffSessionId);
  }
  @Header('Cache-Control', 'no-store')
  @Get('accounts')
  @UseGuards(StaffGuard, AdminGuard)
  accounts() {
    return this.auth.accounts();
  }
  @Header('Cache-Control', 'no-store')
  @Post('accounts')
  @UseGuards(StaffGuard, AdminGuard, StaffCsrfGuard)
  create(@Body() body: unknown, @Req() request: StaffRequest) {
    return this.auth.createAccount(body, request.staffSessionId);
  }
  @Header('Cache-Control', 'no-store')
  @Post('accounts/:id')
  @UseGuards(StaffGuard, AdminGuard, StaffCsrfGuard)
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @Req() request: StaffRequest,
  ) {
    return this.auth.updateAccount(id, body, request.staffSessionId);
  }
  @Header('Cache-Control', 'no-store')
  @Post('accounts/:id/queues')
  @UseGuards(StaffGuard, AdminGuard, StaffCsrfGuard)
  assign(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @Req() request: StaffRequest,
  ) {
    return this.auth.assign(id, body, request.staffSessionId);
  }
}
