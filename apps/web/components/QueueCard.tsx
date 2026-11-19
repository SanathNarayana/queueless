
"use client";

export type Queue = {
  id: string;
  name: string;
  status: string;
  waitingCount: number;
};

type QueueCardProps = {
  queue: Queue;
  ticketId?: string;
  busy: boolean;
  busyAction: "join" | "cancel" | null;
  onJoin: (queueId: string) => void;
  onCancel: (queueId: string, ticketId: string) => void;
};

export default function QueueCard({
  queue,
  ticketId,
  busy,
  busyAction,
  onJoin,
  onCancel,
}: QueueCardProps) {
  const isOpen = queue.status.toLowerCase() === "open";

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-xl font-semibold text-slate-900">
          {queue.name}
        </h2>

        <span
          className={`rounded-full px-3 py-1 text-xs font-medium ${
            isOpen
              ? "bg-green-100 text-green-700"
              : "bg-red-100 text-red-700"
          }`}
        >
          {isOpen ? "Open" : "Closed"}
        </span>
      </div>

      <div className="my-6">
        <p className="text-4xl font-bold text-slate-900">
          {queue.waitingCount}
        </p>
        <p className="text-sm text-slate-500">
          People waiting
        </p>
      </div>

      {ticketId ? (
        <div className="space-y-4">
          <div className="rounded-xl bg-blue-50 p-4">
            <p className="mb-2 text-sm font-semibold text-blue-900">
              Your saved ticket
            </p>

            <p className="break-all font-mono text-xs text-blue-700">
              {ticketId}
            </p>

            <p className="mt-2 text-xs text-blue-600">
              Saved on this device. Ticket status is not
              rechecked after a refresh yet.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onCancel(queue.id, ticketId)}
            disabled={busy}
            className="w-full rounded-xl border border-red-300 px-4 py-3 font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "cancel"
              ? "Cancelling..."
              : "Cancel Ticket"}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onJoin(queue.id)}
          disabled={busy || !isOpen}
          className="w-full rounded-xl bg-blue-600 px-4 py-3 font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busyAction === "join"
            ? "Joining..."
            : isOpen
              ? "Join Queue"
              : "Queue Closed"}
        </button>
      )}
    </article>
  );
}
