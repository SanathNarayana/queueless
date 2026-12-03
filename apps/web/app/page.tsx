
"use client";

import { useCallback, useEffect, useState } from "react";

import { QueueRefresh, startQueuePolling, retainIfEqual } from "../lib/queue-refresh";

import QueueCard, {
  type Queue,
  type TicketDetails,
} from "../components/QueueCard";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const STORAGE_KEY = "queueless:saved-tickets:v1";

type SavedTickets = Record<string, string>;

type ApiMessage = {
  message?: string | string[];
};

type JoinResponse = TicketDetails & {
  message: string;
  waitingCount: number;
};

type CancelResponse = {
  message: string;
  waitingCount: number;
};

function getErrorMessage(data: ApiMessage): string {
  if (Array.isArray(data.message)) {
    return data.message.join(", ");
  }

  return data.message || "Request failed";
}

export default function Home() {
  const [unavailableTickets] = useState(() => new Set<string>());
  const [refreshControl] = useState(() => new QueueRefresh());
  const [queues, setQueues] = useState<Queue[]>([]);
  const [savedTickets, setSavedTickets] =
    useState<SavedTickets>({});
  const [ticketDetails, setTicketDetails] =
    useState<Record<string, TicketDetails>>({});

  const [loading, setLoading] = useState(true);
  const [ticketsLoaded, setTicketsLoaded] = useState(false);
  const [busyQueueId, setBusyQueueId] =
    useState<string | null>(null);
  const [busyAction, setBusyAction] =
    useState<"join" | "cancel" | null>(null);

  const [error, setError] = useState("");

  const refreshData = useCallback(
    async (tickets: SavedTickets, foreground = false) => {
      if (foreground) setLoading(true);
      try {
        await refreshControl.refresh(async (signal) => {
          try {
            const response = await fetch(`${API_URL}/queues`, { cache: "no-store", credentials: "include", signal });
            if (!response.ok) throw new Error("Unable to load queues");
            const data: Queue[] = await response.json();
            let failed = false;
            const unavailable = (queueId: string, ticketId: string): [string, TicketDetails] => [queueId, { ticketId, queueId, ticketNumber: null, status: "unavailable", position: null, peopleAhead: null }];
            const results = await Promise.all(Object.entries(tickets).map(async ([queueId, ticketId]) => {
              if (unavailableTickets.has(ticketId)) return unavailable(queueId, ticketId);
              try {
                const response = await fetch(`${API_URL}/queues/${encodeURIComponent(queueId)}/tickets/${encodeURIComponent(ticketId)}`, { cache: "no-store", credentials: "include", signal });
                if ([400, 401, 403, 404].includes(response.status)) {
                  if (!signal.aborted) unavailableTickets.add(ticketId);
                  return unavailable(queueId, ticketId);
                }
                if (!response.ok) throw new Error("Unable to load ticket");
                return [queueId, await response.json()] as [string, TicketDetails];
              } catch {
                failed = true;
                return null;
              }
            }));
            if (signal.aborted) return;
            setQueues(previous => retainIfEqual(previous, data));
            setTicketDetails(previous => {
              const next = Object.fromEntries(Object.keys(tickets).filter(id => previous[id]).map(id => [id, previous[id]]));
              for (const result of results) if (result) next[result[0]] = result[1];
              return retainIfEqual(previous, next);
            });
            setError(failed ? "Some ticket updates failed. Showing the last available status; retrying automatically." : "");
          } catch {
            if (!signal.aborted || signal.reason?.name === "TimeoutError") setError("Connection lost. Showing the last available data; retrying automatically.");
          }
        });
      } finally {
        if (foreground) setLoading(false);
      }
    }, [refreshControl, unavailableTickets]
  );

  useEffect(() => {
    async function restoreTickets() {
      let storedTickets: SavedTickets = {};

      try {
        const stored = localStorage.getItem(STORAGE_KEY);

        if (stored) {
          const parsed: unknown = JSON.parse(stored);

          if (
            parsed &&
            typeof parsed === "object" &&
            !Array.isArray(parsed)
          ) {
            storedTickets = Object.fromEntries(
              Object.entries(parsed).filter(
                ([key, value]) =>
                  typeof key === "string" &&
                  typeof value === "string"
              )
            ) as SavedTickets;
          }
        }
      } catch {
        console.warn("Could not load saved tickets");
      }

      await refreshData(storedTickets, true);
      setSavedTickets(storedTickets);
      setTicketsLoaded(true);
    }

    void restoreTickets();
  }, [refreshData]);

  useEffect(() => {
    if (!ticketsLoaded) return;
    return startQueuePolling(() => { void refreshData(savedTickets); }, () => refreshControl.invalidate());
  }, [ticketsLoaded, savedTickets, refreshData, refreshControl]);

  useEffect(() => () => refreshControl.invalidate(), [refreshControl]);

  function saveTickets(tickets: SavedTickets) {
    setSavedTickets(tickets);

    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(tickets)
      );
    } catch {
      setError("Unable to save tickets on this device.");
    }
  }

  function updateWaitingCount(
    queueId: string,
    waitingCount: number
  ) {
    setQueues((previous) =>
      previous.map((queue) =>
        queue.id === queueId
          ? { ...queue, waitingCount }
          : queue
      )
    );
  }

  async function joinQueue(queueId: string) {
    if (refreshControl.actionPending || busyQueueId || savedTickets[queueId]) {
      return;
    }

    const release = refreshControl.beginAction();
    setBusyQueueId(queueId);
    setBusyAction("join");
    setError("");

    try {
      await refreshControl.waitForRead();
      const response = await fetch(
        `${API_URL}/queues/${queueId}/join`,
        { method: "POST", credentials: "include", headers: { "x-queueless-csrf": "1" }, signal: AbortSignal.timeout(10000) }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(getErrorMessage(data));
      }

      const ticket = data as JoinResponse;

      if (!ticket.ticketId) {
        throw new Error("API did not return a ticket ID");
      }

      saveTickets({
        ...savedTickets,
        [queueId]: ticket.ticketId,
      });

      setTicketDetails((previous) => ({
        ...previous,
        [queueId]: {
          ticketId: ticket.ticketId,
          ticketNumber: ticket.ticketNumber,
          queueId: ticket.queueId,
          status: ticket.status,
          position: ticket.position,
          peopleAhead: ticket.peopleAhead,
        },
      }));

      updateWaitingCount(queueId, ticket.waitingCount);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to join queue"
      );
    } finally {
      release();
      setBusyQueueId(null);
      setBusyAction(null);
    }
  }

  async function cancelTicket(
    queueId: string,
    ticketId: string
  ) {
    if (refreshControl.actionPending || busyQueueId) {
      return;
    }

    const release = refreshControl.beginAction();
    setBusyQueueId(queueId);
    setBusyAction("cancel");
    setError("");

    try {
      await refreshControl.waitForRead();
      const response = await fetch(
        `${API_URL}/queues/${queueId}/tickets/${ticketId}/cancel`,
        { method: "POST", credentials: "include", headers: { "x-queueless-csrf": "1" }, signal: AbortSignal.timeout(10000) }
      );

      const data = await response.json();

      if ([400, 401, 403, 404].includes(response.status)) {
        unavailableTickets.add(ticketId);
        setTicketDetails(previous => ({ ...previous, [queueId]: {
          ticketId, queueId, ticketNumber: null, status: "unavailable", position: null, peopleAhead: null,
        } }));
        throw new Error("This browser session can no longer manage that ticket. Staff can assist with existing tickets.");
      }
      if (!response.ok) {
        throw new Error(getErrorMessage(data));
      }

      const result = data as CancelResponse;

      const updatedTickets = { ...savedTickets };
      delete updatedTickets[queueId];

      saveTickets(updatedTickets);

      setTicketDetails((previous) => {
        const next = { ...previous };
        delete next[queueId];
        return next;
      });

      updateWaitingCount(queueId, result.waitingCount);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to cancel ticket"
      );
    } finally {
      release();
      setBusyQueueId(null);
      setBusyAction(null);
    }
  }

  function forgetTicket(queueId: string) {
    refreshControl.invalidate();
    const updatedTickets = { ...savedTickets };
    delete updatedTickets[queueId];

    saveTickets(updatedTickets);

    setTicketDetails((previous) => {
      const next = { ...previous };
      delete next[queueId];
      return next;
    });
  }

  return (
    <main className="min-h-screen bg-slate-50 px-5 py-12">
      <div className="mx-auto max-w-5xl">
        <header className="mb-10">
          <h1 className="text-4xl font-bold text-slate-900">
            QueueLess
          </h1>

          <p className="mt-3 text-slate-600">
            Join a queue without standing in line.
          </p>
        </header>

        <div className="mb-6 flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold text-slate-800">
            Available Queues
          </h2>

          <button
            type="button"
            disabled={loading || busyQueueId !== null}
            onClick={() => void refreshData(savedTickets, true)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {(loading || !ticketsLoaded) &&
          queues.length === 0 && (
            <p className="text-slate-500">
              Loading queues...
            </p>
          )}

        {!loading &&
          ticketsLoaded &&
          queues.length === 0 && (
            <p className="text-slate-500">
              No queues available.
            </p>
          )}

        {ticketsLoaded && queues.length > 0 && (
          <div className="grid gap-6 md:grid-cols-2">
            {queues.map((queue) => (
              <QueueCard
                key={queue.id}
                queue={queue}
                ticketId={savedTickets[queue.id]}
                ticket={ticketDetails[queue.id]}
                busy={busyQueueId !== null || loading}
                busyAction={
                  busyQueueId === queue.id
                    ? busyAction
                    : null
                }
                onJoin={joinQueue}
                onCancel={cancelTicket}
                onForget={forgetTicket}
              />
            ))}
          </div>
        )}

        <p className="mt-8 text-xs text-slate-500">
          Queues and ticket status update every five seconds while this tab is visible.
          Ticket references are saved on this device.
          Tickets belong to this browser’s guest session. Clearing cookies or session expiry ends customer access; staff can assist with older tickets.
        </p>
      </div>
    </main>
  );
}
