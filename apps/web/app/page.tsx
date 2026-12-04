"use client";

import { useCallback, useEffect, useState } from "react";

import {
  QueueRefresh,
  startQueuePolling,
  retainIfEqual,
} from "../lib/queue-refresh";

import {
  AppShell,
  Notice,
  PageHeading,
  PollingNote,
} from "../components/AppShell";
import TicketCard from "../components/TicketCard";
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
  const [savedTickets, setSavedTickets] = useState<SavedTickets>({});
  const [ticketDetails, setTicketDetails] = useState<
    Record<string, TicketDetails>
  >({});

  const [loading, setLoading] = useState(true);
  const [hasLoadedQueues, setHasLoadedQueues] = useState(false);
  const [recentTicketId, setRecentTicketId] = useState<string | null>(null);
  const [ticketsLoaded, setTicketsLoaded] = useState(false);
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"join" | "cancel" | null>(null);

  const [error, setError] = useState("");

  const refreshData = useCallback(
    async (tickets: SavedTickets, foreground = false) => {
      if (foreground) setLoading(true);
      try {
        await refreshControl.refresh(async (signal) => {
          try {
            const response = await fetch(`${API_URL}/queues`, {
              cache: "no-store",
              credentials: "include",
              signal,
            });
            if (!response.ok) throw new Error("Unable to load queues");
            const data: Queue[] = await response.json();
            let failed = false;
            const unavailable = (
              queueId: string,
              ticketId: string,
            ): [string, TicketDetails] => [
              queueId,
              {
                ticketId,
                queueId,
                ticketNumber: null,
                status: "unavailable",
                position: null,
                peopleAhead: null,
              },
            ];
            const results = await Promise.all(
              Object.entries(tickets).map(async ([queueId, ticketId]) => {
                if (unavailableTickets.has(ticketId))
                  return unavailable(queueId, ticketId);
                try {
                  const response = await fetch(
                    `${API_URL}/queues/${encodeURIComponent(queueId)}/tickets/${encodeURIComponent(ticketId)}`,
                    { cache: "no-store", credentials: "include", signal },
                  );
                  if ([400, 401, 403, 404].includes(response.status)) {
                    if (!signal.aborted) unavailableTickets.add(ticketId);
                    return unavailable(queueId, ticketId);
                  }
                  if (!response.ok) throw new Error("Unable to load ticket");
                  return [queueId, await response.json()] as [
                    string,
                    TicketDetails,
                  ];
                } catch {
                  failed = true;
                  return null;
                }
              }),
            );
            if (signal.aborted) return;
            setQueues((previous) => retainIfEqual(previous, data));
            setHasLoadedQueues(true);
            setTicketDetails((previous) => {
              const next = Object.fromEntries(
                Object.keys(tickets)
                  .filter((id) => previous[id])
                  .map((id) => [id, previous[id]]),
              );
              for (const result of results)
                if (result) next[result[0]] = result[1];
              return retainIfEqual(previous, next);
            });
            setError(
              failed
                ? "Some ticket updates failed. Showing the last available status; retrying automatically."
                : "",
            );
          } catch {
            if (!signal.aborted || signal.reason?.name === "TimeoutError")
              setError(
                "Connection lost. Showing the last available data; retrying automatically.",
              );
          }
        });
      } finally {
        if (foreground) setLoading(false);
      }
    },
    [refreshControl, unavailableTickets],
  );

  useEffect(() => {
    let active = true;
    async function restoreTickets() {
      let storedTickets: SavedTickets = {};

      try {
        const stored = localStorage.getItem(STORAGE_KEY);

        if (stored) {
          const parsed: unknown = JSON.parse(stored);

          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            storedTickets = Object.fromEntries(
              Object.entries(parsed).filter(
                ([key, value]) =>
                  typeof key === "string" && typeof value === "string",
              ),
            ) as SavedTickets;
          }
        }
      } catch {
        console.warn("Could not load saved tickets");
      }

      // Strict Mode may leave a cancelled initial read settling. Wait before retrying.
      await refreshControl.waitForRead().catch(() => {});
      if (!active) return;
      await refreshData(storedTickets, true);
      if (!active) return;
      setSavedTickets(storedTickets);
      setTicketsLoaded(true);
    }

    void restoreTickets();
    return () => {
      active = false;
      refreshControl.invalidate();
    };
  }, [refreshData, refreshControl]);

  useEffect(() => {
    if (!ticketsLoaded) return;
    return startQueuePolling(
      () => {
        void refreshData(savedTickets);
      },
      () => refreshControl.invalidate(),
    );
  }, [ticketsLoaded, savedTickets, refreshData, refreshControl]);

  useEffect(() => () => refreshControl.invalidate(), [refreshControl]);

  function saveTickets(tickets: SavedTickets) {
    setSavedTickets(tickets);

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tickets));
    } catch {
      setError("Unable to save tickets on this device.");
    }
  }

  function updateWaitingCount(queueId: string, waitingCount: number) {
    setQueues((previous) =>
      previous.map((queue) =>
        queue.id === queueId ? { ...queue, waitingCount } : queue,
      ),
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
      const response = await fetch(`${API_URL}/queues/${queueId}/join`, {
        method: "POST",
        credentials: "include",
        headers: { "x-queueless-csrf": "1" },
        signal: AbortSignal.timeout(10000),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(getErrorMessage(data));
      }

      const ticket = data as JoinResponse;

      if (!ticket.ticketId) {
        throw new Error("API did not return a ticket ID");
      }

      setRecentTicketId(ticket.ticketId);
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
      setError(err instanceof Error ? err.message : "Unable to join queue");
    } finally {
      release();
      setBusyQueueId(null);
      setBusyAction(null);
    }
  }

  async function cancelTicket(queueId: string, ticketId: string) {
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
        {
          method: "POST",
          credentials: "include",
          headers: { "x-queueless-csrf": "1" },
          signal: AbortSignal.timeout(10000),
        },
      );

      const data = await response.json();

      if ([400, 401, 403, 404].includes(response.status)) {
        unavailableTickets.add(ticketId);
        setTicketDetails((previous) => ({
          ...previous,
          [queueId]: {
            ticketId,
            queueId,
            ticketNumber: null,
            status: "unavailable",
            position: null,
            peopleAhead: null,
          },
        }));
        throw new Error(
          "This browser can no longer manage that ticket. Browser access cannot be recovered.",
        );
      }
      if (!response.ok) {
        throw new Error(getErrorMessage(data));
      }

      const result = data as CancelResponse;

      // Preserve the confirmed cancellation receipt, including across reloads.
      setTicketDetails((previous) => ({
        ...previous,
        [queueId]: {
          ...previous[queueId],
          ticketId,
          queueId,
          status: "cancelled",
          position: null,
          peopleAhead: null,
        },
      }));

      updateWaitingCount(queueId, result.waitingCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to cancel ticket");
    } finally {
      release();
      setBusyQueueId(null);
      setBusyAction(null);
    }
  }

  function forgetTicket(queueId: string) {
    if (busyQueueId) return;
    refreshControl.invalidate();
    setError("");
    const updatedTickets = { ...savedTickets };
    delete updatedTickets[queueId];

    saveTickets(updatedTickets);

    setTicketDetails((previous) => {
      const next = { ...previous };
      delete next[queueId];
      return next;
    });
  }

  const saved = Object.entries(savedTickets).sort(([a], [b]) => {
    const priority = (id: string) =>
      ({ called: 0, waiting: 1, unavailable: 2, served: 3, cancelled: 4 })[
        ticketDetails[id]?.status
      ] ?? 2;
    return priority(a) - priority(b);
  });
  const available = queues
    .filter((queue) => !savedTickets[queue.id])
    .sort((a, b) => Number(b.status === "open") - Number(a.status === "open"));
  const queueList = (
    <div className="queue-grid">
      {available.map((queue) => (
        <QueueCard
          key={queue.id}
          queue={queue}
          busy={busyQueueId !== null || loading}
          joining={busyQueueId === queue.id && busyAction === "join"}
          onJoin={joinQueue}
        />
      ))}
    </div>
  );

  return (
    <AppShell active="customer">
      <PageHeading
        eyebrow="Customer dashboard"
        title={
          saved.length
            ? saved.length === 1
              ? "Your ticket."
              : "Your tickets."
            : "Find your queue."
        }
        action={
          <button
            type="button"
            className="button"
            disabled={loading || !ticketsLoaded || busyQueueId !== null}
            onClick={() => void refreshData(savedTickets, true)}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        }
      >
        {!saved.length && "Join here. Keep your place from this browser."}
      </PageHeading>
      {error && <Notice>{error}</Notice>}
      {(!ticketsLoaded || (!hasLoadedQueues && loading)) && (
        <p className="loading-state" role="status">
          Loading queues and saved tickets…
        </p>
      )}
      {ticketsLoaded && saved.length > 0 && (
        <div className="ticket-stack">
          {saved.map(([queueId, ticketId]) => (
            <TicketCard
              key={ticketId}
              queueId={queueId}
              queueName={
                queues.find((queue) => queue.id === queueId)?.name ??
                "Saved queue"
              }
              ticketId={ticketId}
              focusAfterJoin={recentTicketId === ticketId}
              ticket={ticketDetails[queueId]}
              busy={busyQueueId !== null}
              cancelling={busyQueueId === queueId && busyAction === "cancel"}
              onCancel={cancelTicket}
              onForget={forgetTicket}
            />
          ))}
        </div>
      )}
      {ticketsLoaded &&
        hasLoadedQueues &&
        available.length > 0 &&
        (saved.length ? (
          <details className="other-queues">
            <summary>Browse other queues</summary>
            {queueList}
          </details>
        ) : (
          <section aria-labelledby="available-heading">
            <div className="section-heading">
              <h2 id="available-heading">Available queues</h2>
            </div>
            {queueList}
          </section>
        ))}
      {ticketsLoaded && hasLoadedQueues && queues.length === 0 && (
        <section className="empty-state">
          <h2>No services available right now.</h2>
          <p>Check back later or ask at the service desk.</p>
        </section>
      )}
      {!saved.length && ticketsLoaded && hasLoadedQueues && (
        <div className="section-space">
          <PollingNote />
        </div>
      )}
      <details className="context-help">
        <summary>How tickets work in this browser</summary>
        <p>
          No account is needed. Ticket references are saved on this device, and
          access belongs to this browser’s guest session. Refreshing keeps your
          ticket while the session is valid.
        </p>
        <p>
          Clearing cookies or session expiry ends access. There is no sign-in or
          ticket recovery. Staff can process existing tickets, but cannot
          restore browser access. Removing a saved reference does not cancel the
          ticket.
        </p>
        <p>
          Queues and ticket details refresh every five seconds while this tab is
          visible. You can also use Refresh.
        </p>
      </details>
    </AppShell>
  );
}
