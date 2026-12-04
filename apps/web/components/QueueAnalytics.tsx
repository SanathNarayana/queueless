"use client";

import { useEffect, useRef, useState } from "react";
import { Notice, PageHeading } from "./AppShell";

type Metrics = {
  created: number;
  served: number;
  cancelled: number;
  cohortWaiting: number;
  cohortCalled: number;
  waitingNow: number;
  calledNow: number;
  averageWaitSeconds: number | null;
  measuredCount: number;
  missingCallTimestampCount: number;
};
type Report = {
  snapshotAt: string;
  reportingTimezone: string;
  filters: {
    from: string;
    to: string;
    queue: string | null;
    startUtc: string;
    endUtcExclusive: string;
  };
  summary: Metrics;
  daily: { date: string; created: number }[];
  perQueue: (Metrics & { queueId: string; queueName: string })[];
};
type Request = <T>(
  path: string,
  method?: "GET" | "POST",
  body?: unknown,
  signal?: AbortSignal,
) => Promise<T>;
function berlinToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (name: string) => parts.find((p) => p.type === name)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
function initialRange() {
  const to = berlinToday();
  return {
    to,
    from: new Date(new Date(`${to}T00:00:00Z`).getTime() - 13 * 86400000)
      .toISOString()
      .slice(0, 10),
  };
}
function rangeError(from: string, to: string) {
  const a = new Date(`${from}T00:00:00Z`),
    b = new Date(`${to}T00:00:00Z`);
  if (
    !Number.isFinite(+a) ||
    !Number.isFinite(+b) ||
    a.toISOString().slice(0, 10) !== from ||
    b.toISOString().slice(0, 10) !== to
  )
    return "Choose valid start and end dates.";
  return +b < +a || (+b - +a) / 86400000 >= 90
    ? "Choose an ordered range of at most 90 calendar days."
    : "";
}
function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date + "T00:00:00Z"));
}
function waitLabel(seconds: number | null) {
  if (seconds === null) return "Not available";
  return `${new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(seconds / 60)} min`;
}
function ActivityChart({ daily }: { daily: Report["daily"] }) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) =>
      setWidth(Math.max(240, Math.floor(entries[0].contentRect.width))),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const max = Math.max(1, ...daily.map((d) => d.created));
  const chartWidth = width - 48,
    step = chartWidth / Math.max(1, daily.length);
  const labels = new Set([
    0,
    Math.floor((daily.length - 1) / 2),
    daily.length - 1,
  ]);
  return (
    <div ref={container} className="analytics-chart">
      <svg
        viewBox={`0 0 ${width} 220`}
        role="img"
        aria-labelledby="activity-chart-title activity-chart-description"
      >
        <title id="activity-chart-title">Daily tickets created</title>
        <desc id="activity-chart-description">
          {daily.length} calendar {daily.length === 1 ? "day" : "days"} in
          Europe/Berlin. {daily.reduce((n, d) => n + d.created, 0)} tickets
          created. Exact daily values are in the table below.
        </desc>
        {[0, max].map((value) => (
          <g key={value}>
            <line
              x1="32"
              x2={width - 16}
              y1={180 - (value / max) * 145}
              y2={180 - (value / max) * 145}
              className="analytics-gridline"
            />
            <text x="24" y={184 - (value / max) * 145} textAnchor="end">
              {value}
            </text>
          </g>
        ))}
        {daily.map((day, i) => (
          <g key={day.date}>
            <rect
              x={32 + i * step + step * 0.15}
              y={180 - (day.created / max) * 145}
              width={step * 0.7}
              height={(day.created / max) * 145}
              rx={Math.min(3, step * 0.15)}
            >
              <title>
                {dateLabel(day.date)}: {day.created} tickets
              </title>
            </rect>
            {labels.has(i) && (
              <text
                x={
                  i === 0
                    ? 32
                    : i === daily.length - 1
                      ? width - 16
                      : 32 + (i + 0.5) * step
                }
                y="204"
                textAnchor={
                  i === 0 ? "start" : i === daily.length - 1 ? "end" : "middle"
                }
              >
                {dateLabel(day.date).replace(/ \d{4}$/, "")}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}
export function QueueAnalytics({
  request,
  queues,
  onSessionExpired,
}: {
  request: Request;
  queues: { id: string; name: string }[];
  onSessionExpired: () => void;
}) {
  const [range, setRange] = useState(initialRange);
  const [queue, setQueue] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const invalid = rangeError(range.from, range.to);
  useEffect(() => {
    if (invalid) return;
    const abort = new AbortController();
    const query = new URLSearchParams({ from: range.from, to: range.to });
    if (queue) query.set("queue", queue);
    // Defer startup so Strict Mode's cancelled first mount never sends a duplicate request.
    const timer = setTimeout(() => {
      setLoading(true);
      setError("");
      void request<Report>(
        `/staff/analytics?${query}`,
        "GET",
        undefined,
        abort.signal,
      )
        .then((report) => {
          if (!abort.signal.aborted) setData(report);
        })
        .catch((cause: unknown) => {
          if (abort.signal.aborted) return;
          const status =
            cause && typeof cause === "object" && "status" in cause
              ? cause.status
              : null;
          if (status === 401) {
            setData(null);
            onSessionExpired();
            return;
          }
          if (status === 403) setData(null);
          setError(
            status === 403
              ? "Administrator access is required to view analytics."
              : cause instanceof TypeError ||
                  (cause instanceof DOMException &&
                    cause.name === "TimeoutError")
                ? "Cannot connect. Showing the last successful snapshot, if available. Use Refresh to retry."
                : cause instanceof Error
                  ? cause.message
                  : "Could not load analytics. Please retry.",
          );
        })
        .finally(() => {
          if (!abort.signal.aborted) setLoading(false);
        });
    }, 0);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [
    range.from,
    range.to,
    queue,
    refresh,
    request,
    onSessionExpired,
    invalid,
  ]);
  const summary = data?.summary;
  return (
    <>
      <PageHeading
        eyebrow="Administrator workspace"
        title="Queue analytics."
        action={
          <button
            type="button"
            className="button button-secondary"
            disabled={loading || !!invalid}
            onClick={() => setRefresh((n) => n + 1)}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        }
      >
        Ticket activity and recorded outcomes, without the guesswork.
      </PageHeading>
      <p className="analytics-context">
        This portfolio instance contains development records, not real customer
        usage or business performance.
      </p>
      <div className="analytics-filters">
        <label className="form-field">
          From
          <input
            type="date"
            value={range.from}
            onChange={(event) => {
              const from = event.currentTarget.value;
              setRange((old) => ({ ...old, from }));
            }}
          />
        </label>
        <label className="form-field">
          To
          <input
            type="date"
            value={range.to}
            onChange={(event) => {
              const to = event.currentTarget.value;
              setRange((old) => ({ ...old, to }));
            }}
          />
        </label>
        <label className="form-field">
          Queue
          <select
            value={queue}
            onChange={(event) => setQueue(event.target.value)}
          >
            <option value="">All queues</option>
            {queues.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="analytics-context">
        Inclusive calendar dates in Europe/Berlin · maximum 90 days.
      </p>
      {invalid && <Notice error>{invalid}</Notice>}
      {error && <Notice error>{error}</Notice>}
      <div role="status" className="analytics-updated">
        {loading
          ? "Loading a new snapshot…"
          : data
            ? `Last updated ${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "Europe/Berlin" }).format(new Date(data.snapshotAt))} · Europe/Berlin`
            : "No analytics snapshot available."}
      </div>
      {data && summary && (
        <>
          <p className="analytics-applied">
            Showing tickets created {dateLabel(data.filters.from)}–
            {dateLabel(data.filters.to)} ·{" "}
            {data.filters.queue ? data.perQueue[0]?.queueName : "All queues"}.
            Outcomes are current at this snapshot; waiting and called counts
            include all creation dates.
          </p>
          <dl className="analytics-metrics">
            {(
              [
                [
                  "Tickets created",
                  summary.created,
                  "Within the creation period",
                ],
                [
                  "Served",
                  summary.served,
                  "Current outcome of this creation cohort",
                ],
                [
                  "Cancelled",
                  summary.cancelled,
                  "Current outcome of this creation cohort",
                ],
                [
                  "Waiting now",
                  summary.waitingNow,
                  "All creation dates · selected queues",
                ],
                [
                  "Currently called",
                  summary.calledNow,
                  "All creation dates · selected queues",
                ],
                [
                  "Average wait to call",
                  waitLabel(summary.averageWaitSeconds),
                  `${summary.measuredCount} recorded ${summary.measuredCount === 1 ? "wait" : "waits"} in this creation cohort`,
                ],
              ] as const
            ).map(([label, value, note]) => (
              <div key={label} className="analytics-metric">
                <dt>{label}</dt>
                <dd
                  className={
                    value === "Not available" ? "analytics-missing" : undefined
                  }
                >
                  {value}
                  <span>{note}</span>
                </dd>
              </div>
            ))}
          </dl>
          {summary.created === 0 && (
            <Notice>
              No tickets were created in this period. Current waiting and called
              counts may still include older tickets.
            </Notice>
          )}
          <section
            className="analytics-panel"
            aria-labelledby="analytics-activity-heading"
          >
            <h2 id="analytics-activity-heading">Tickets created over time</h2>
            <p className="analytics-context">
              Daily counts · Europe/Berlin · tickets, not unique people
            </p>
            <ActivityChart daily={data.daily} />
            <details>
              <summary>View daily values</summary>
              <table className="analytics-table">
                <caption>
                  Daily ticket creation counts in the displayed period
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Tickets created</th>
                  </tr>
                </thead>
                <tbody>
                  {data.daily.map((day) => (
                    <tr key={day.date}>
                      <th scope="row">{dateLabel(day.date)}</th>
                      <td>{day.created}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </section>
          <section
            className="analytics-panel"
            aria-labelledby="analytics-queues-heading"
          >
            <h2 id="analytics-queues-heading">Queue breakdown</h2>
            <p className="analytics-context">
              Created, served and cancelled: creation period. Waiting and
              called: all creation dates.
            </p>
            {data.perQueue.length === 0 ? (
              <p>No queues are available.</p>
            ) : (
              <div
                className="analytics-table-scroll"
                role="region"
                aria-label="Queue analytics breakdown"
                tabIndex={0}
              >
                <table className="analytics-table">
                  <caption>Queue totals and measured waits</caption>
                  <thead>
                    <tr>
                      {[
                        "Queue",
                        "Created",
                        "Served",
                        "Cancelled",
                        "Waiting now",
                        "Called now",
                        "Average wait",
                        "Measured waits",
                      ].map((label) => (
                        <th scope="col" key={label}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.perQueue.map((q) => (
                      <tr key={q.queueId}>
                        <th scope="row">{q.queueName}</th>
                        <td>{q.created}</td>
                        <td>{q.served}</td>
                        <td>{q.cancelled}</td>
                        <td>{q.waitingNow}</td>
                        <td>{q.calledNow}</td>
                        <td>{waitLabel(q.averageWaitSeconds)}</td>
                        <td>{q.measuredCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="analytics-mobile-queues">
              {data.perQueue.map((q) => (
                <section key={q.queueId} aria-label={q.queueName}>
                  <h3>{q.queueName}</h3>
                  <dl>
                    {(
                      [
                        ["Created", q.created],
                        ["Served", q.served],
                        ["Cancelled", q.cancelled],
                        ["Waiting now", q.waitingNow],
                        ["Called now", q.calledNow],
                        ["Average wait", waitLabel(q.averageWaitSeconds)],
                        ["Measured waits", q.measuredCount],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          </section>
          <details className="analytics-panel">
            <summary>How these numbers are measured</summary>
            <p>
              Served and cancelled describe the current outcomes of tickets
              created in the displayed period, not when service or cancellation
              happened. Average wait measures creation to first call, using
              recorded call timestamps only; it is not service duration or a
              prediction.
            </p>
            <p>
              {summary.missingCallTimestampCount} called or served tickets in
              this cohort have no usable call timestamp and are excluded from
              the average. Historical timestamps are never estimated. Zero
              measured waits means “Not available”; a recorded zero-duration
              wait is shown as 0 min.
            </p>
          </details>
        </>
      )}
    </>
  );
}
