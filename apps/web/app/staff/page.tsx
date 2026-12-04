"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppShell,
  Notice,
  PageHeading,
  PollingNote,
  StatusBadge,
} from "../../components/AppShell";
import {
  QueueRefresh,
  startQueuePolling,
  retainIfEqual,
} from "../../lib/queue-refresh";
import { QueueAnalytics } from "../../components/QueueAnalytics";
import { StaffAccounts } from "../../components/StaffAccounts";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
class StaffRequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
type Identity = {
  id: string;
  email: string;
  name: string;
  role: "STAFF" | "ADMIN";
};
type QueueSummary = { id: string; name: string; status: string };
type StaffTicket = {
  ticketId: string;
  ticketNumber: number | null;
  status: string;
};
type StaffQueue = {
  queueId: string;
  queueName: string;
  waitingCount: number;
  calledTicket: StaffTicket | null;
  waitingTickets: StaffTicket[];
};
function ticketLabel(ticket: StaffTicket) {
  return ticket.ticketNumber === null
    ? `Legacy (${ticket.ticketId.slice(0, 8)})`
    : `#${String(ticket.ticketNumber).padStart(3, "0")}`;
}
export default function StaffPage() {
  const [control] = useState(() => new QueueRefresh());
  const [user, setUser] = useState<Identity | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [queuesLoaded, setQueuesLoaded] = useState(false);
  const [workspace, setWorkspace] = useState<"desk" | "accounts" | "analytics">(
    "desk",
  );
  const [message, setMessage] = useState("");
  const [queues, setQueues] = useState<QueueSummary[]>([]);
  const [queueId, setQueueId] = useState("");
  const [queue, setQueue] = useState<StaffQueue | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const authBusy = useRef(false);

  const request = useCallback(
    async <T,>(
      path: string,
      method: "GET" | "POST" = "GET",
      body?: unknown,
      signal?: AbortSignal,
    ): Promise<T> => {
      const response = await fetch(`${API_URL}${path}`, {
        method,
        credentials: "include",
        cache: "no-store",
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
          : AbortSignal.timeout(10000),
        headers:
          method === "POST"
            ? { "Content-Type": "application/json", "x-queueless-csrf": "1" }
            : {},
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (response.status === 401 && path !== "/staff/login") {
        throw new StaffRequestError(
          401,
          "Your staff session has ended. Please sign in again.",
        );
      }
      if (response.status === 403)
        throw new StaffRequestError(
          403,
          "You don’t have permission for this action. Refresh your queue list or contact an administrator.",
        );
      if (response.status === 429)
        throw new Error(
          "Too many login attempts. Please try again in 15 minutes.",
        );
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Request failed. Please try again.",
        );
      return data as T;
    },
    [],
  );

  useEffect(() => {
    const abort = new AbortController();
    void request<Identity>("/staff/me", "GET", undefined, abort.signal)
      .then((identity) => {
        if (!abort.signal.aborted) {
          setUser(identity);
          setError("");
        }
      })
      .catch((error) => {
        if (
          !abort.signal.aborted &&
          (error instanceof TypeError ||
            (error instanceof DOMException && error.name === "TimeoutError"))
        )
          setError(
            "Cannot connect. Retry signing in when the connection returns.",
          );
      })
      .finally(() => {
        if (!abort.signal.aborted) setRestoring(false);
      });
    return () => abort.abort();
  }, [request]);

  const refresh = useCallback(async () => {
    await control.refresh(async (signal) => {
      try {
        const available = await request<QueueSummary[]>(
          "/staff/queues",
          "GET",
          undefined,
          signal,
        );
        if (signal.aborted) return;
        setQueues((previous) => retainIfEqual(previous, available));
        setQueuesLoaded(true);
        const selected = available.some((q) => q.id === queueId)
          ? queueId
          : (available[0]?.id ?? "");
        if (selected !== queueId) {
          setQueue(null);
          setQueueId(selected);
        }
        if (!selected) {
          setQueue(null);
          setError("");
          return;
        }
        const data = await request<StaffQueue>(
          `/queues/${encodeURIComponent(selected)}/staff`,
          "GET",
          undefined,
          signal,
        );
        if (!signal.aborted) {
          setQueue((previous) => retainIfEqual(previous, data));
          setError("");
        }
      } catch (error) {
        if (!signal.aborted && error instanceof StaffRequestError) {
          setQueue(null);
          if (error.status === 401) {
            setUser(null);
            setQueues([]);
            setQueueId("");
          }
        }
        if (!signal.aborted || signal.reason?.name === "TimeoutError")
          setError(
            error instanceof TypeError || signal.reason?.name === "TimeoutError"
              ? "Connection lost. Showing the last available data; retrying automatically."
              : error instanceof Error
                ? error.message
                : "Cannot refresh queue.",
          );
      }
    });
  }, [control, queueId, request]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void control
      .waitForRead()
      .catch(() => {})
      .then(() => {
        if (active) void refresh();
      });
    const stop = startQueuePolling(
      () => {
        void refresh();
      },
      () => control.invalidate(),
    );
    return () => {
      active = false;
      stop();
    };
  }, [user, refresh, control]);

  const analyticsSessionExpired = useCallback(() => {
    control.invalidate();
    setUser(null);
    setQueue(null);
    setQueues([]);
    setQueueId("");
    setWorkspace("desk");
    setError("Your staff session has ended. Please sign in again.");
  }, [control]);

  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (authBusy.current) return;
    authBusy.current = true;
    setBusy(true);
    setError("");
    setWorkspace("desk");
    setMessage("");
    setQueuesLoaded(false);
    try {
      setUser(
        await request<Identity>("/staff/login", "POST", { email, password }),
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : "Cannot sign in.");
    } finally {
      setPassword("");
      setBusy(false);
      authBusy.current = false;
    }
  }
  async function logout() {
    if (authBusy.current || control.actionPending) return;
    authBusy.current = true;
    const release = control.beginAction();
    setBusy(true);
    try {
      await control.waitForRead().catch(() => {});
      await request("/staff/logout", "POST");
      setWorkspace("desk");
      setMessage("");
      setQueuesLoaded(false);
      setUser(null);
      setQueue(null);
      setQueues([]);
      setQueueId("");
      setError("");
    } catch {
      setError("Logout could not be confirmed. Please retry when connected.");
    } finally {
      release();
      setBusy(false);
      authBusy.current = false;
    }
  }
  async function performAction(path: string) {
    if (control.actionPending || authBusy.current) return;
    const release = control.beginAction();
    setBusy(true);
    setError("");
    try {
      await control.waitForRead().catch(() => {});
      await request(path, "POST");
      setMessage(
        path.endsWith("/serve")
          ? "Ticket marked as served."
          : "Next ticket called.",
      );
      setQueue(
        await request<StaffQueue>(
          `/queues/${encodeURIComponent(queueId)}/staff`,
        ),
      );
    } catch (error) {
      if (error instanceof StaffRequestError) {
        setQueue(null);
        if (error.status === 401) {
          setUser(null);
          setQueues([]);
          setQueueId("");
        }
      }
      setError(
        error instanceof Error
          ? error.message
          : "Action failed. Refresh to check the latest state.",
      );
    } finally {
      release();
      setBusy(false);
    }
  }
  return (
    <AppShell
      active="staff"
      identity={
        user && (
          <>
            <span className="identity-name">
              {user.name}
              <span className="role-label">{user.role}</span>
            </span>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void logout()}
            >
              Log out
            </button>
          </>
        )
      }
    >
      {user?.role === "ADMIN" && (
        <nav className="workspace-tabs" aria-label="Administrator workspace">
          <button
            type="button"
            aria-pressed={workspace === "desk"}
            onClick={() => setWorkspace("desk")}
          >
            Queue desk
          </button>
          <button
            type="button"
            aria-pressed={workspace === "accounts"}
            onClick={() => setWorkspace("accounts")}
          >
            Staff accounts
          </button>
          <button
            type="button"
            aria-pressed={workspace === "analytics"}
            onClick={() => setWorkspace("analytics")}
          >
            Analytics
          </button>
        </nav>
      )}
      {restoring ? (
        <p className="loading-state" role="status">
          Checking your staff session…
        </p>
      ) : !user ? (
        <>
          <PageHeading eyebrow="Staff workspace" title="Welcome back.">
            Sign in to manage your assigned queues.
          </PageHeading>
          {error && <Notice error>{error}</Notice>}
          <section className="login-panel" aria-labelledby="sign-in-heading">
            <h2 id="sign-in-heading">Staff sign in</h2>
            <form onSubmit={login}>
              <label className="form-field">
                Email
                <input
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={busy}
                />
              </label>
              <label className="form-field">
                Password
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={busy}
                />
              </label>
              <button className="button button-primary" disabled={busy}>
                {busy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          </section>
        </>
      ) : workspace === "analytics" && user.role === "ADMIN" ? (
        <QueueAnalytics
          request={request}
          queues={queues}
          onSessionExpired={analyticsSessionExpired}
        />
      ) : workspace === "accounts" && user.role === "ADMIN" ? (
        <StaffAccounts request={request} queues={queues} />
      ) : (
        <>
          <PageHeading
            eyebrow={
              user.role === "ADMIN"
                ? "Administrator workspace"
                : "Staff workspace"
            }
            title="Queue desk."
          />
          {error && <Notice error>{error}</Notice>}
          <div className="queue-toolbar">
            {queues.length > 0 && (
              <label className="queue-select">
                {user.role === "ADMIN" ? "Queue" : "Assigned queue"}
                <select
                  value={queueId}
                  disabled={busy}
                  onChange={(event) => {
                    control.invalidate();
                    setQueue(null);
                    setQueueId(event.target.value);
                    setMessage("");
                  }}
                >
                  {queues.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="refresh-group">
              <PollingNote />
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => void refresh()}
              >
                Refresh
              </button>
            </div>
          </div>
          {!queuesLoaded && !error && (
            <p className="loading-state" role="status">
              Loading your queues…
            </p>
          )}
          {queuesLoaded && !queues.length && (
            <section className="empty-state">
              <h2>
                {user.role === "ADMIN"
                  ? "No queues available."
                  : "No queues assigned yet."}
              </h2>
              <p>
                {user.role === "ADMIN"
                  ? "Queues will appear here when available."
                  : "Contact an administrator to get access to a service queue."}
              </p>
            </section>
          )}
          {queues.length > 0 && !queue && !error && (
            <p className="loading-state" role="status">
              Loading selected queue…
            </p>
          )}
          {queue && (
            <div className="desk-grid" aria-label={queue.queueName}>
              <section
                className={`called-panel ${queue.calledTicket ? "has-called" : ""}`}
                aria-labelledby="called-heading"
              >
                <div className="section-heading">
                  <h2 id="called-heading">
                    {queue.calledTicket
                      ? "Currently called"
                      : "Ready for the next customer"}
                  </h2>
                  {queue.calledTicket && <StatusBadge status="called" />}
                </div>
                <p className="ticket-number" aria-live="polite">
                  {queue.calledTicket ? ticketLabel(queue.calledTicket) : "—"}
                </p>
                <p className="desk-description">
                  {queue.calledTicket
                    ? "Called to the desk. Mark served when the visit is complete."
                    : queue.waitingTickets.length
                      ? `The next waiting ticket is ${ticketLabel(queue.waitingTickets[0])}.`
                      : "No waiting customers. New tickets appear automatically."}
                </p>
                {queue.calledTicket ? (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy}
                    onClick={() =>
                      void performAction(
                        `/queues/${encodeURIComponent(queueId)}/tickets/${encodeURIComponent(queue.calledTicket!.ticketId)}/serve`,
                      )
                    }
                  >
                    {busy
                      ? "Saving…"
                      : `Mark ${ticketLabel(queue.calledTicket)} as served`}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy || queue.waitingCount === 0}
                    onClick={() =>
                      void performAction(
                        `/queues/${encodeURIComponent(queueId)}/call-next`,
                      )
                    }
                  >
                    {busy
                      ? "Calling…"
                      : queue.waitingTickets.length
                        ? `Call next · ${ticketLabel(queue.waitingTickets[0])}`
                        : "Call next ticket"}
                  </button>
                )}
                <p className="field-help">
                  {queue.calledTicket
                    ? "Serve this ticket before calling another."
                    : "Calling a ticket does not happen automatically."}
                </p>
              </section>
              <section
                className="waiting-panel"
                aria-labelledby="waiting-heading"
              >
                <div className="section-heading">
                  <h2 id="waiting-heading">Waiting customers</h2>
                  <span className="status-badge">
                    {queue.waitingCount} waiting
                  </span>
                </div>
                {queue.waitingTickets.length ? (
                  <ol className="waiting-list">
                    {queue.waitingTickets.map((ticket, index) => (
                      <li key={ticket.ticketId}>
                        <span className="waiting-number">
                          {ticketLabel(ticket)}
                        </span>
                        <span className="waiting-position">
                          {index === 0
                            ? "NEXT IN LINE"
                            : `Position ${index + 1}`}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="waiting-empty">No customers are waiting.</p>
                )}
                <p className="field-help">Oldest waiting ticket first.</p>
              </section>
            </div>
          )}
          {message && (
            <p className="success-message" role="status">
              {message}
            </p>
          )}
        </>
      )}
    </AppShell>
  );
}
