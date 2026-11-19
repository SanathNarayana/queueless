
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class QueuesService {
  constructor(private readonly prisma: PrismaService) {}

  // Get all queues and their waiting counts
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

  // Create a new ticket when someone joins a queue
  async joinQueue(id: string) {
    const queue = await this.prisma.queue.findUnique({
      where: { slug: id },
    });

    if (!queue) {
      throw new NotFoundException('Queue not found');
    }

    if (queue.status !== 'OPEN') {
      throw new ConflictException('Queue is closed');
    }

    const ticket = await this.prisma.ticket.create({
      data: {
        queueId: queue.id,
      },
    });

    const waitingCount = await this.prisma.ticket.count({
      where: {
        queueId: queue.id,
        status: 'WAITING',
      },
    });

    return {
      message: 'Successfully joined queue',
      queueId: queue.slug,
      ticketId: ticket.id,
      waitingCount,
    };
  }

  // Cancel an existing waiting ticket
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
      queueId: queue.slug,
      waitingCount,
    };
  }
}
