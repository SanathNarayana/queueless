
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';

import { StaffAuthService } from '../staff/staff-auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class QueuesService {
  constructor(private readonly prisma: PrismaService, private readonly staffAuth: StaffAuthService) {}

  // List all queues and count waiting tickets.
  async getQueues() {
    const queues = await this.prisma.queue.findMany({
      select: {
        slug: true,
        name: true,
        status: true,
        _count: {
          select: {
            tickets: {
              where: { status: 'WAITING' },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return queues.map((queue) => ({
      id: queue.slug,
      name: queue.name,
      status: queue.status.toLowerCase(),
      waitingCount: queue._count.tickets,
    }));
  }

  // Read staff queue data without modifying tickets.
  async getStaffQueue(queueSlug: string, sessionId: string) {
    return this.prisma.$transaction(async tx => {
      await this.staffAuth.authorize(tx, sessionId, queueSlug);
      const queue = await tx.queue.findUnique({
        where: { slug: queueSlug },
        select: {
          name: true,
          tickets: {
            where: {
              status: { in: ['WAITING', 'CALLED'] },
            },
            orderBy: [
              { createdAt: 'asc' },
              { id: 'asc' },
            ],
            select: {
              id: true,
              number: true,
              status: true,
            },
          },
        },
      });

      if (!queue) {
        throw new NotFoundException('Queue not found');
      }

      const tickets = queue.tickets.map((ticket) => ({
        ticketId: ticket.id,
        ticketNumber: ticket.number,
        status: ticket.status.toLowerCase(),
      }));

      const waitingTickets = tickets.filter(
        (ticket) => ticket.status === 'waiting',
      );

      return {
        queueId: queueSlug,
        queueName: queue.name,
        waitingCount: waitingTickets.length,
        calledTicket:
          tickets.find((ticket) => ticket.status === 'called') ??
          null,
        waitingTickets,
      };
    });
  }

  // Retrieve a ticket and calculate its position.
  async getTicket(queueSlug: string, ticketId: string, guestSessionId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const ticket = await tx.ticket.findFirst({
          where: {
            id: ticketId,
            guestSessionId,
            guestSession: { is: { expiresAt: { gt: new Date() } } },
            queue: {
              is: { slug: queueSlug },
            },
          },
          select: {
            id: true,
            queueId: true,
            number: true,
            status: true,
            createdAt: true,
          },
        });

        if (!ticket) {
          throw new NotFoundException('Ticket not found');
        }

        let position: number | null = null;

        if (ticket.status === 'WAITING') {
          position = await tx.ticket.count({
            where: {
              queueId: ticket.queueId,
              status: 'WAITING',
              OR: [
                {
                  createdAt: {
                    lt: ticket.createdAt,
                  },
                },
                {
                  createdAt: ticket.createdAt,
                  id: { lte: ticket.id },
                },
              ],
            },
          });
        }

        return {
          ticketId: ticket.id,
          ticketNumber: ticket.number,
          queueId: queueSlug,
          status: ticket.status.toLowerCase(),
          position,
          peopleAhead: position === null ? null : position - 1,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  // Join a queue and assign a permanent ticket number.
  async joinQueue(queueSlug: string, guestSessionId: string) {
    const ticket = await this.prisma.$transaction(
      async (tx) => {
        const queue = await tx.queue.findUnique({
          where: { slug: queueSlug },
        });

        if (!queue) {
          throw new NotFoundException('Queue not found');
        }

        if (queue.status !== 'OPEN') {
          throw new ConflictException('Queue is closed');
        }

        const updatedQueue = await tx.queue.update({
          where: {
            id: queue.id,
            status: 'OPEN',
          },
          data: {
            nextTicketNumber: {
              increment: 1,
            },
          },
          select: {
            nextTicketNumber: true,
          },
        });

        const activeOwner = await tx.guestSession.findFirst({
          where: { id: guestSessionId, expiresAt: { gt: new Date() } },
          select: { id: true },
        });
        if (!activeOwner) throw new UnauthorizedException('Guest session missing or expired');

        return tx.ticket.create({
          data: {
            queueId: queue.id,
            guestSessionId,
            number: updatedQueue.nextTicketNumber - 1,
          },
        });
      },
    );

    const [details, waitingCount] = await Promise.all([
      this.getTicket(queueSlug, ticket.id, guestSessionId),
      this.prisma.ticket.count({
        where: {
          queueId: ticket.queueId,
          status: 'WAITING',
        },
      }),
    ]);

    return {
      message: 'Successfully joined queue',
      ...details,
      waitingCount,
    };
  }

  // Cancel a waiting ticket.
  async cancelTicket(queueSlug: string, ticketId: string, guestSessionId: string) {
    const queue = await this.prisma.queue.findUnique({
      where: { slug: queueSlug },
    });

    if (!queue) {
      throw new NotFoundException('Queue not found');
    }

    const owned = await this.prisma.ticket.findFirst({
      where: { id: ticketId, queueId: queue.id, guestSessionId,
        guestSession: { is: { expiresAt: { gt: new Date() } } } },
      select: { id: true },
    });
    if (!owned) throw new NotFoundException('Ticket not found');

    const result = await this.prisma.ticket.updateMany({
      where: {
        id: ticketId,
        guestSessionId,
        guestSession: { is: { expiresAt: { gt: new Date() } } },
        queueId: queue.id,
        status: 'WAITING',
      },
      data: {
        status: 'CANCELLED',
      },
    });

    if (result.count === 0) {
      throw new ConflictException(
        'Ticket not found or no longer waiting',
      );
    }

    const waitingCount = await this.prisma.ticket.count({
      where: {
        queueId: queue.id,
        status: 'WAITING',
      },
    });

    return {
      message: 'Ticket cancelled successfully',
      ticketId,
      queueId: queue.slug,
      waitingCount,
    };
  }

  // STAFF: Call the next waiting ticket.
  async callNext(queueSlug: string, sessionId: string) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.staffAuth.authorize(tx, sessionId, queueSlug);
          const queue = await tx.queue.findUnique({
            where: { slug: queueSlug },
            select: {
              id: true,
              slug: true,
            },
          });

          if (!queue) {
            throw new NotFoundException('Queue not found');
          }

          const currentlyCalled = await tx.ticket.findFirst({
            where: {
              queueId: queue.id,
              status: 'CALLED',
            },
            select: { id: true },
          });

          if (currentlyCalled) {
            throw new ConflictException(
              'Mark the currently called ticket as served first',
            );
          }

          const nextTicket = await tx.ticket.findFirst({
            where: {
              queueId: queue.id,
              status: 'WAITING',
            },
            orderBy: [
              { createdAt: 'asc' },
              { id: 'asc' },
            ],
            select: {
              id: true,
              number: true,
            },
          });

          if (!nextTicket) {
            throw new NotFoundException(
              'No waiting tickets available',
            );
          }

          const result = await tx.ticket.updateMany({
            where: {
              id: nextTicket.id,
              queueId: queue.id,
              status: 'WAITING',
            },
            data: {
              status: 'CALLED',
              calledAt: new Date(),
            },
          });

          if (result.count !== 1) {
            throw new ConflictException(
              'Ticket changed; please retry',
            );
          }

          return {
            message: 'Next ticket called successfully',
            queueId: queue.slug,
            ticketId: nextTicket.id,
            ticketNumber: nextTicket.number,
            status: 'called',
          };
        },
        {
          isolationLevel: 'Serializable',
        },
      );
    } catch (error) {
      if (
        error !== null &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2034'
      ) {
        throw new ConflictException(
          'Queue changed during this request; please retry',
        );
      }

      throw error;
    }
  }

  // STAFF: Mark a called ticket as served.
  async serveTicket(queueSlug: string, ticketId: string, sessionId: string) {
    return this.prisma.$transaction(async tx => {
      await this.staffAuth.authorize(tx, sessionId, queueSlug);
      const queue = await tx.queue.findUnique({
        where: { slug: queueSlug },
      });

      if (!queue) {
        throw new NotFoundException('Queue not found');
      }

      const result = await tx.ticket.updateMany({
        where: {
          id: ticketId,
          queueId: queue.id,
          status: 'CALLED',
        },
        data: {
          status: 'SERVED',
        },
      });

      if (result.count !== 1) {
        throw new ConflictException(
          'Ticket not found or not currently called',
        );
      }

      return {
        message: 'Ticket marked as served',
        queueId: queue.slug,
        ticketId,
        status: 'served',
      };
    });
  }
}
