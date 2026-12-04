"use client";

import { StatusBadge } from "./AppShell";

export type Queue = {
  id: string;
  name: string;
  status: string;
  waitingCount: number;
};
export type TicketDetails = {
  ticketId: string;
  ticketNumber: number | null;
  queueId: string;
  status: string;
  position: number | null;
  peopleAhead: number | null;
};

export default function QueueCard({
  queue,
  busy,
  joining,
  onJoin,
}: {
  queue: Queue;
  busy: boolean;
  joining: boolean;
  onJoin: (queueId: string) => void;
}) {
  const open = queue.status.toLowerCase() === "open";
  return (
    <article className="queue-card">
      <div className="section-heading">
        <h3>{queue.name}</h3>
        <StatusBadge status={open ? "open" : "closed"} />
      </div>
      <p className="queue-count">
        <strong>{queue.waitingCount}</strong>
        <span>
          {queue.waitingCount === 1 ? "person waiting" : "people waiting"}
        </span>
      </p>
      <button
        className="button button-primary"
        type="button"
        disabled={busy || !open}
        onClick={() => onJoin(queue.id)}
      >
        {joining ? "Joining…" : open ? "Join queue" : "Queue closed"}
        {open && !joining && <span aria-hidden="true">→</span>}
      </button>
    </article>
  );
}
