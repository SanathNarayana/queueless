import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

export const REPORTING_TIMEZONE = 'Europe/Berlin';
const DAY = 86400000;
export function analyticsFilters(query: Record<string, unknown>) {
  const date = (value: unknown) => {
    if (
      typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      value.startsWith('0000')
    )
      throw new BadRequestException('Use calendar dates in YYYY-MM-DD format');
    const parsed = new Date(value + 'T00:00:00.000Z');
    if (
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    )
      throw new BadRequestException('Calendar date is invalid');
    return parsed.getTime();
  };
  if (Object.keys(query).some((key) => !['from', 'to', 'queue'].includes(key)))
    throw new BadRequestException('Unknown analytics filter');
  const from = date(query.from),
    to = date(query.to);
  if (to < from || (to - from) / DAY >= 90)
    throw new BadRequestException(
      'Choose an ordered date range of at most 90 calendar days',
    );
  if (
    query.queue !== undefined &&
    (typeof query.queue !== 'string' ||
      query.queue.length > 100 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(query.queue))
  )
    throw new BadRequestException('Queue filter is invalid');
  return {
    from: query.from as string,
    to: query.to as string,
    queue: (query.queue as string | undefined) ?? null,
  };
}
type QueueAggregate = {
  queueId: string;
  queueName: string;
  created: number;
  served: number;
  cancelled: number;
  cohortWaiting: number;
  cohortCalled: number;
  waitingNow: number;
  calledNow: number;
  waitSecondsTotal: number;
  measuredCount: number;
  missingCallTimestampCount: number;
};
@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async report(query: Record<string, unknown>, sessionId: string) {
    const filters = analyticsFilters(query);
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        // Recheck identity inside the same read snapshot; FOR SHARE is not allowed in a read-only transaction.
        const session = await tx.staffSession.findFirst({
          where: {
            id: sessionId,
            expiresAt: { gt: new Date() },
            account: { active: true },
          },
          select: { account: { select: { role: true } } },
        });
        if (!session)
          throw new UnauthorizedException('Staff session missing or expired');
        if (session.account.role !== 'ADMIN')
          throw new ForbiddenException('Administrator access required');
        const [snapshot] = await tx.$queryRaw<
          { snapshotAt: Date; startUtc: Date; endUtcExclusive: Date }[]
        >`
        SELECT transaction_timestamp() AS "snapshotAt",
          (${filters.from}::date::timestamp AT TIME ZONE ${REPORTING_TIMEZONE}) AS "startUtc",
          ((${filters.to}::date + 1)::timestamp AT TIME ZONE ${REPORTING_TIMEZONE}) AS "endUtcExclusive"`;
        // Prisma timestamps are UTC without a timezone. Convert the Berlin calendar boundaries to UTC explicitly.
        const perQueue = await tx.$queryRaw<QueueAggregate[]>`
        WITH bounds AS (
          SELECT (${filters.from}::date::timestamp AT TIME ZONE ${REPORTING_TIMEZONE}) AT TIME ZONE 'UTC' AS start,
                 ((${filters.to}::date + 1)::timestamp AT TIME ZONE ${REPORTING_TIMEZONE}) AT TIME ZONE 'UTC' AS finish
        )
        SELECT q.slug AS "queueId", q.name AS "queueName",
          count(t.id) FILTER (WHERE t."createdAt" >= b.start AND t."createdAt" < b.finish)::int AS created,
          count(t.id) FILTER (WHERE t."createdAt" >= b.start AND t."createdAt" < b.finish AND t.status = 'SERVED')::int AS served,
          count(t.id) FILTER (WHERE t."createdAt" >= b.start AND t."createdAt" < b.finish AND t.status = 'CANCELLED')::int AS cancelled,
          count(t.id) FILTER (WHERE t."createdAt" >= b.start AND t."createdAt" < b.finish AND t.status = 'WAITING')::int AS "cohortWaiting",
          count(t.id) FILTER (WHERE t."createdAt" >= b.start AND t."createdAt" < b.finish AND t.status = 'CALLED')::int AS "cohortCalled",
          count(t.id) FILTER (WHERE t.status = 'WAITING')::int AS "waitingNow",
          count(t.id) FILTER (WHERE t.status = 'CALLED')::int AS "calledNow",
          COALESCE(sum(EXTRACT(EPOCH FROM (t."calledAt" - t."createdAt"))) FILTER (
            WHERE t."createdAt" >= b.start AND t."createdAt" < b.finish AND t."calledAt" >= t."createdAt"),0)::double precision AS "waitSecondsTotal",
          count(t.id) FILTER (WHERE t."createdAt" >= b.start AND t."createdAt" < b.finish AND t."calledAt" >= t."createdAt")::int AS "measuredCount",
          count(t.id) FILTER (WHERE t."createdAt" >= b.start AND t."createdAt" < b.finish AND t.status IN ('CALLED','SERVED') AND (t."calledAt" IS NULL OR t."calledAt" < t."createdAt"))::int AS "missingCallTimestampCount"
        FROM "Queue" q CROSS JOIN bounds b LEFT JOIN "Ticket" t ON t."queueId" = q.id
        WHERE (${filters.queue}::text IS NULL OR q.slug = ${filters.queue})
        GROUP BY q.id ORDER BY q.name, q.slug`;
        if (filters.queue && perQueue.length === 0)
          throw new NotFoundException('Queue not found');
        const daily = await tx.$queryRaw<{ date: string; created: number }[]>`
        WITH days AS (SELECT generate_series(${filters.from}::date, ${filters.to}::date, interval '1 day')::date AS day),
        activity AS (
          SELECT (t."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${REPORTING_TIMEZONE})::date AS day, count(*)::int AS created
          FROM "Ticket" t JOIN "Queue" q ON q.id = t."queueId"
          WHERE (${filters.queue}::text IS NULL OR q.slug = ${filters.queue})
            AND t."createdAt" >= (${filters.from}::date::timestamp AT TIME ZONE ${REPORTING_TIMEZONE}) AT TIME ZONE 'UTC'
            AND t."createdAt" < ((${filters.to}::date + 1)::timestamp AT TIME ZONE ${REPORTING_TIMEZONE}) AT TIME ZONE 'UTC'
          GROUP BY 1
        ) SELECT to_char(days.day, 'YYYY-MM-DD') AS date, COALESCE(activity.created, 0)::int AS created
          FROM days LEFT JOIN activity USING(day) ORDER BY days.day`;
        const sum = (
          key: keyof Omit<QueueAggregate, 'queueId' | 'queueName'>,
        ) => perQueue.reduce((n, q) => n + q[key], 0);
        const measuredCount = sum('measuredCount');
        const present = (q: QueueAggregate) => ({
          queueId: q.queueId,
          queueName: q.queueName,
          created: q.created,
          served: q.served,
          cancelled: q.cancelled,
          cohortWaiting: q.cohortWaiting,
          cohortCalled: q.cohortCalled,
          waitingNow: q.waitingNow,
          calledNow: q.calledNow,
          averageWaitSeconds: q.measuredCount
            ? q.waitSecondsTotal / q.measuredCount
            : null,
          measuredCount: q.measuredCount,
          missingCallTimestampCount: q.missingCallTimestampCount,
        });
        return {
          snapshotAt: snapshot.snapshotAt.toISOString(),
          reportingTimezone: REPORTING_TIMEZONE,
          filters: {
            ...filters,
            startUtc: snapshot.startUtc.toISOString(),
            endUtcExclusive: snapshot.endUtcExclusive.toISOString(),
          },
          summary: {
            created: sum('created'),
            served: sum('served'),
            cancelled: sum('cancelled'),
            cohortWaiting: sum('cohortWaiting'),
            cohortCalled: sum('cohortCalled'),
            waitingNow: sum('waitingNow'),
            calledNow: sum('calledNow'),
            averageWaitSeconds: measuredCount
              ? sum('waitSecondsTotal') / measuredCount
              : null,
            measuredCount,
            missingCallTimestampCount: sum('missingCallTimestampCount'),
          },
          daily,
          perQueue: perQueue.map(present),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
