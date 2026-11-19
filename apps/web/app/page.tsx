
"use client";

import { useCallback, useEffect, useState } from "react";

import QueueCard, {
  type Queue,
} from "../components/QueueCard";

const API_URL = "http://localhost:4000";
const STORAGE_KEY = "queueless:saved-tickets:v1";

type SavedTickets = Record<string, string>;

type TicketResponse = {
  ticketId?: string;
  waitingCount?: number;
  message?: string | string[];
};

function getErrorMessage(data: TicketResponse): string {
  if (Array.isArray(data.message)) {
    return data.message.join(", ");
  }

  return data.message || "Request failed";
}

export default function Home() {
  const [queues, setQueues] = useState<Queue[]>([]);
  const [savedTickets, setSavedTickets] =
    useState<SavedTickets>({});

  const [loading, setLoading] = useState(true);
  const [ticketsLoaded, setTicketsLoaded] = useState(false);
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);
  const [busyAction, setBusyAction] =
    useState<"join" | "cancel" | null>(null);

  const [error, setError] = useState("");

  const loadQueues = useCallback(async () => {
    try {
      const response = await fetch(`${API_URL}/queues`, {
        cache: "no-store",
      });

      if (!response.ok) {
        throw new Error("Unable to load queues");
      }

      const data: Queue[] = await response.json();
      setQueues(data);
      setError("");
    } catch {
      setError(
        "Cannot connect to the QueueLess API. Check that NestJS is running on port 4000."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);

      if (stored) {
        const parsed: unknown = JSON.parse(stored);

        if (
          parsed &&
          typeof parsed === "object" &&
          !Array.isArray(parsed)
        ) {
          const validTickets = Object.fromEntries(
            Object.entries(parsed).filter(
              ([key, value]) =>
                typeof key === "string" &&
                typeof value === "string"
            )
          ) as SavedTickets;

          setSavedTickets(validTickets);
        }
      }
    } catch {
      console.warn("Could not load saved tickets");
    } finally {
      setTicketsLoaded(true);
    }

    void loadQueues();
  }, [loadQueues]);

  function saveTickets(tickets: SavedTickets) {
    setSavedTickets(tickets);

    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(tickets)
      );
    } catch {
      setError(
        "Ticket information could not be saved to this device."
      );
    }
  }

  function updateWaitingCount(
    queueId: string,
    waitingCount?: number
  ) {
    if (typeof waitingCount !== "number") {
      return;
    }

    setQueues((previous) =>
      previous.map((queue) =>
        queue.id === queueId
          ? { ...queue, waitingCount }
          : queue
      )
    );
  }

  async function joinQueue(queueId: string) {
    if (busyQueueId || savedTickets[queueId]) {
      return;
    }

    setBusyQueueId(queueId);
    setBusyAction("join");
    setError("");

    try {
      const response = await fetch(
        `${API_URL}/queues/${queueId}/join`,
        { method: "POST" }
      );

      const data: TicketResponse = await response.json();

      if (!response.ok) {
        throw new Error(getErrorMessage(data));
      }

      if (!data.ticketId) {
        throw new Error("The API did not return a ticket ID");
      }

      saveTickets({
        ...savedTickets,
        [queueId]: data.ticketId,
      });

      updateWaitingCount(queueId, data.waitingCount);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to join queue"
      );
    } finally {
      setBusyQueueId(null);
      setBusyAction(null);
    }
  }

  async function cancelTicket(
    queueId: string,
    ticketId: string
  ) {
    if (busyQueueId) {
      return;
    }

    setBusyQueueId(queueId);
    setBusyAction("cancel");
    setError("");

    try {
      const response = await fetch(
        `${API_URL}/queues/${queueId}/tickets/${ticketId}/cancel`,
        { method: "POST" }
      );

      const data: TicketResponse = await response.json();

      if (!response.ok) {
        throw new Error(getErrorMessage(data));
      }

      const updatedTickets = { ...savedTickets };
      delete updatedTickets[queueId];

      saveTickets(updatedTickets);
      updateWaitingCount(queueId, data.waitingCount);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to cancel ticket"
      );
    } finally {
      setBusyQueueId(null);
      setBusyAction(null);
    }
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
            onClick={() => void loadQueues()}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700 hover:bg-slate-100"
          >
            Refresh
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

        {(loading || !ticketsLoaded) && (
          <p className="text-slate-500">
            Loading queues...
          </p>
        )}

        {!loading && ticketsLoaded && queues.length === 0 && (
          <p className="text-slate-500">
            No queues available.
          </p>
        )}

        {!loading && ticketsLoaded && (
          <div className="grid gap-6 md:grid-cols-2">
            {queues.map((queue) => (
              <QueueCard
                key={queue.id}
                queue={queue}
                ticketId={savedTickets[queue.id]}
                busy={busyQueueId !== null}
                busyAction={
                  busyQueueId === queue.id
                    ? busyAction
                    : null
                }
                onJoin={joinQueue}
                onCancel={cancelTicket}
              />
            ))}
          </div>
        )}

        <p className="mt-8 text-xs text-slate-500">
          Development version: tickets are stored locally
          on this device. Secure ticket ownership and
          live status verification are coming later.
        </p>
      </div>
    </main>
  );
}
