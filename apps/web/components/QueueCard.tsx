
"use client";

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

type QueueCardProps = {
  queue: Queue;
  ticketId?: string;
  ticket?: TicketDetails;
  busy: boolean;
  busyAction: "join" | "cancel" | null;
  onJoin: (queueId: string) => void;
  onCancel: (queueId: string, ticketId: string) => void;
  onForget: (queueId: string) => void;
};

export default function QueueCard({
  queue,
  ticketId,
  ticket,
  busy,
  busyAction,
  onJoin,
  onCancel,
  onForget,
}: QueueCardProps) {
  const isOpen = queue.status.toLowerCase() === "open";

  const ticketLabel =
    ticket?.ticketNumber == null
      ? "Legacy ticket"
      : `#${String(ticket.ticketNumber).padStart(3, "0")}`;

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
            <p className="text-sm font-semibold text-blue-900">
              Your ticket
            </p>

            {ticket && ticket.status !== "unavailable" ? (
              <>
                <div className="mt-3 flex items-center justify-between gap-3">
                  <p className="text-3xl font-bold text-blue-700">
                    {ticketLabel}
                  </p>

                  <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold capitalize text-blue-700">
                    {ticket.status}
                  </span>
                </div>

                {ticket.status === "waiting" && (
                  <>
                    <div className="mt-4 grid grid-cols-2 gap-3">
                      <div className="rounded-lg bg-white p-3">
                        <p className="text-xs text-slate-500">
                          Position
                        </p>
                        <p className="text-2xl font-bold text-slate-900">
                          {ticket.position ?? "—"}
                        </p>
                      </div>

                      <div className="rounded-lg bg-white p-3">
                        <p className="text-xs text-slate-500">
                          People ahead
                        </p>
                        <p className="text-2xl font-bold text-slate-900">
                          {ticket.peopleAhead ?? "—"}
                        </p>
                      </div>
                    </div>

                    <p className="mt-3 text-xs text-blue-700">
                      Your position updates automatically every five seconds.
                    </p>
                  </>
                )}
              </>
            ) : (
              <p className="mt-3 text-sm text-blue-700">
                {ticket?.status === "unavailable"
                  ? "This ticket is not accessible to this browser session. Its session may have expired, or it may be a legacy ticket. Staff can assist. Removing this saved reference does not cancel the ticket."
                  : "Ticket saved, but its current status could not be retrieved."}
              </p>
            )}

            <p className="mt-4 break-all font-mono text-xs text-slate-500">
              Reference: {ticketId}
            </p>
          </div>

          {ticket?.status === "waiting" && (
            <button
              type="button"
              onClick={() => onCancel(queue.id, ticketId)}
              disabled={busy}
              className="w-full rounded-xl border border-red-300 px-4 py-3 font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
            >
              {busyAction === "cancel"
                ? "Cancelling..."
                : "Cancel Ticket"}
            </button>
          )}

          {(ticket?.status === "unavailable" || ticket?.status === "cancelled" ||
            ticket?.status === "served") && (
            <button
              type="button"
              onClick={() => onForget(queue.id)}
              disabled={busy}
              className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Remove Saved Ticket
            </button>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onJoin(queue.id)}
          disabled={busy || !isOpen}
          className="w-full rounded-xl bg-blue-600 px-4 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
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
