"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  QueueRefresh,
  startQueuePolling,
  retainIfEqual,
} from "../../lib/queue-refresh";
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

  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (authBusy.current) return;
    authBusy.current = true;
    setBusy(true);
    setError("");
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
    <main className="min-h-screen bg-slate-50 px-5 py-12">
      <div className="mx-auto max-w-4xl">
        <Link
          href="/"
          className="text-sm font-medium text-blue-600 hover:underline"
        >
          ← Customer View
        </Link>
        <header className="my-8">
          <h1 className="text-4xl font-bold text-slate-900">QueueLess Staff</h1>
          <p className="mt-2 text-slate-600">
            Manage queues and call the next customer.
          </p>
        </header>
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {restoring ? (
            <p>Checking your session…</p>
          ) : !user ? (
            <form onSubmit={login} className="space-y-4">
              <h2 className="text-lg font-semibold text-slate-900">
                Staff sign in
              </h2>
              <label className="block text-sm text-slate-700">
                Email
                <input
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={busy}
                  className="mt-2 block w-full rounded-lg border border-slate-300 p-3"
                />
              </label>
              <label className="block text-sm text-slate-700">
                Password
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={busy}
                  className="mt-2 block w-full rounded-lg border border-slate-300 p-3"
                />
              </label>
              <button
                disabled={busy}
                className="rounded-lg bg-slate-900 px-5 py-3 text-white disabled:opacity-50"
              >
                {busy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <p className="text-slate-700">
                  {user.name} · {user.role}
                </p>
                <button
                  disabled={busy}
                  onClick={() => void logout()}
                  className="text-blue-600 disabled:opacity-50"
                >
                  Log out
                </button>
              </div>
              <label className="block text-sm font-medium text-slate-700">
                Queue
                <select
                  value={queueId}
                  disabled={busy || !queues.length}
                  onChange={(event) => {
                    control.invalidate();
                    setQueue(null);
                    setQueueId(event.target.value);
                  }}
                  className="mt-2 block w-full rounded-lg border border-slate-300 p-3"
                >
                  {queues.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.name}
                    </option>
                  ))}
                </select>
              </label>
              {!queues.length && (
                <p className="text-sm text-slate-600">
                  No queues are assigned to your account. Contact an
                  administrator.
                </p>
              )}
              <button
                disabled={busy}
                onClick={() => void refresh()}
                className="rounded-lg bg-slate-900 px-5 py-3 text-white disabled:opacity-50"
              >
                Refresh Queue
              </button>
            </div>
          )}
          {error && (
            <p
              role="alert"
              className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700"
            >
              {error}
            </p>
          )}
        </section>
        {queue && (
          <div className="mt-6 grid gap-6 md:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-900">
                Currently Called
              </h2>

              {queue.calledTicket ? (
                <div className="mt-6 space-y-4">
                  <p className="text-5xl font-bold text-blue-600">
                    {ticketLabel(queue.calledTicket)}
                  </p>

                  <span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-sm font-medium text-blue-700">
                    Called
                  </span>

                  <button
                    onClick={() =>
                      void performAction(
                        `/queues/${encodeURIComponent(queueId)}/tickets/${encodeURIComponent(queue.calledTicket!.ticketId)}/serve`,
                      )
                    }
                    disabled={busy}
                    className="block w-full rounded-xl bg-teal-700 px-4 py-3 font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    Mark as Served
                  </button>
                </div>
              ) : (
                <p className="mt-6 text-slate-500">
                  No ticket is currently called.
                </p>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-900">
                Waiting Queue
              </h2>

              <p className="mt-2 text-sm text-slate-500">
                {queue.waitingCount} customer(s) waiting
              </p>

              <div className="my-5 max-h-80 space-y-2 overflow-auto">
                {queue.waitingTickets.length === 0 ? (
                  <p className="text-sm text-slate-500">No waiting tickets.</p>
                ) : (
                  queue.waitingTickets.map((ticket, index) => (
                    <div
                      key={ticket.ticketId}
                      className="flex items-center justify-between rounded-lg bg-slate-100 p-3"
                    >
                      <span className="font-semibold text-slate-900">
                        {ticketLabel(ticket)}
                      </span>
                      <span className="text-sm text-slate-500">
                        Position {index + 1}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <button
                onClick={() =>
                  void performAction(
                    `/queues/${encodeURIComponent(queueId)}/call-next`,
                  )
                }
                disabled={
                  busy || !!queue.calledTicket || queue.waitingCount === 0
                }
                className="w-full rounded-xl bg-blue-600 px-4 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {busy ? "Working..." : "Call Next Ticket"}
              </button>

              {queue.calledTicket && (
                <p className="mt-3 text-xs text-slate-500">
                  Finish the called ticket before calling another.
                </p>
              )}
            </section>
          </div>
        )}

        {user?.role === "ADMIN" && (
          <StaffAccounts request={request} queues={queues} />
        )}
      </div>
    </main>
  );
}
