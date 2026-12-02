
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class QueuesService {
  constructor(private readonly prisma: PrismaService) {}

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

  // Read the staff dashboard without changing queue or ticket state.
  async getStaffQueue(queueSlug: string) {
    const queue = await this.prisma.queue.findUnique({
      where: { slug: queueSlug },
      select: {
        name: true,
        tickets: {
          where: { status: { in: ['WAITING', 'CALLED'] } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true, number: true, status: true },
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
    const waitingTickets = tickets.filter((ticket) => ticket.status === 'waiting');

    return {
      queueId: queueSlug,
      queueName: queue.name,
      waitingCount: waitingTickets.length,
      calledTicket: tickets.find((ticket) => ticket.status === 'called') ?? null,
      waitingTickets,
    };
  }

  // Retrieve a ticket and calculate its current position.
  async getTicket(queueSlug: string, ticketId: string) {
    const ticket = await this.prisma.ticket.findFirst({
      where: {
        id: ticketId,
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
      position = await this.prisma.ticket.count({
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
  }

  // Join a queue and assign a permanent ticket number.
  async joinQueue(queueSlug: string) {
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

        const ticketNumber =
          updatedQueue.nextTicketNumber - 1;

        return tx.ticket.create({
          data: {
            queueId: queue.id,
            number: ticketNumber,
          },
        });
      },
    );

    const [details, waitingCount] = await Promise.all([
      this.getTicket(queueSlug, ticket.id),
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

  // Cancel a waiting ticket without deleting its history.
  async cancelTicket(queueSlug: string, ticketId: string) {
    const queue = await this.prisma.queue.findUnique({
      where: { slug: queueSlug },
    });

    if (!queue) {
      throw new NotFoundException('Queue not found');
    }

    const result = await this.prisma.ticket.updateMany({
      where: {
        id: ticketId,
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
      queueId: queueSlug,
      waitingCount,
    };
  }
}
