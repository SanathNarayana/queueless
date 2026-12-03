
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { QueueRefresh, startQueuePolling, retainIfEqual } from "../../lib/queue-refresh";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

type QueueSummary = {
  id: string;
  name: string;
  status: string;
  waitingCount: number;
};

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
  if (ticket.ticketNumber === null) {
    return `Legacy (${ticket.ticketId.slice(0, 8)})`;
  }

  return `#${String(ticket.ticketNumber).padStart(3, "0")}`;
}

export default function StaffPage() {
  const [refreshControl] = useState(() => new QueueRefresh());
  const [authenticated, setAuthenticated] = useState(false);
  const [queues, setQueues] = useState<QueueSummary[]>([]);
  const [queueId, setQueueId] = useState("");
  const [staffKey, setStaffKey] = useState("");
  const [queue, setQueue] = useState<StaffQueue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadQueues() {
      try {
        const response = await fetch(`${API_URL}/queues`);

        if (!response.ok) {
          throw new Error("Cannot load queues");
        }

        const data: QueueSummary[] = await response.json();

        setQueues(data);
        setQueueId(data[0]?.id ?? "");
      } catch {
        setError("Cannot connect to the NestJS API.");
      }
    }

    void loadQueues();
  }, []);

  const staffRequest = useCallback(async <T,>(path: string, method: "GET" | "POST", signal?: AbortSignal): Promise<T> => {
    const response = await fetch(`${API_URL}${path}`, {
      method, cache: "no-store", signal: signal ?? AbortSignal.timeout(10000),
      headers: { "x-staff-key": staffKey.trim() },
    });
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (response.status === 401 || response.status === 403) {
      setAuthenticated(false);
      setQueue(null);
      throw new Error("Staff access expired or the key is invalid. Enter your key and load the queue again.");
    }
    const result = await response.json();
    if (!response.ok) throw new Error(Array.isArray(result?.message) ? result.message.join(", ") : result?.message || "Request failed");
    return result as T;
  }, [staffKey]);

  const refreshStaff = useCallback(async () => {
    await refreshControl.refresh(async signal => {
      try {
        const result = await staffRequest<StaffQueue>(`/queues/${encodeURIComponent(queueId)}/staff`, "GET", signal);
        if (signal.aborted) return;
        setQueue(previous => retainIfEqual(previous, result));
        setAuthenticated(true);
        setError("");
      } catch (error) {
        if (!signal.aborted || signal.reason?.name === "TimeoutError") setError(error instanceof TypeError || signal.reason?.name === "TimeoutError" ? "Connection lost. Showing the last available data; retrying automatically." : error instanceof Error ? error.message : "Connection lost; retrying automatically.");
      }
    });
  }, [queueId, staffRequest, refreshControl]);

  useEffect(() => {
    if (!authenticated || !queueId) return;
    return startQueuePolling(() => { void refreshStaff(); }, () => refreshControl.invalidate());
  }, [authenticated, queueId, refreshStaff, refreshControl]);

  useEffect(() => () => refreshControl.invalidate(), [refreshControl]);

  async function loadStaffQueue() {
    if (refreshControl.actionPending) return;
    if (!staffKey.trim() || !queueId) {
      setError("Enter a staff key and select a queue.");
      return;
    }
    setBusy(true);
    try { await refreshStaff(); } finally { setBusy(false); }
  }

  async function performAction(path: string) {
    if (refreshControl.actionPending) return;
    const release = refreshControl.beginAction();
    setBusy(true);
    setError("");
    try {
      await refreshControl.waitForRead();
      await staffRequest(path, "POST");
      const updated = await staffRequest<StaffQueue>(`/queues/${encodeURIComponent(queueId)}/staff`, "GET");
      setQueue(previous => retainIfEqual(previous, updated));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Action failed. Refresh to check the latest state.");
    } finally {
      release();
      setBusy(false);
    }
  }

  async function callNext() {
    await performAction(
      `/queues/${encodeURIComponent(queueId)}/call-next`
    );
  }

  async function markServed(ticketId: string) {
    await performAction(
      `/queues/${encodeURIComponent(queueId)}/tickets/${encodeURIComponent(ticketId)}/serve`
    );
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
          <h1 className="text-4xl font-bold text-slate-900">
            QueueLess Staff
          </h1>

          <p className="mt-2 text-slate-600">
            Manage queues and call the next customer.
          </p>
        </header>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">
            Staff Access
          </h2>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="block text-sm font-medium text-slate-700">
              Queue
              <select
                disabled={busy}
                value={queueId}
                onChange={(event) => {
                  refreshControl.invalidate();
                  setQueueId(event.target.value);
                  setQueue(null);
                }}
                className="mt-2 w-full rounded-lg border border-slate-300 p-3"
              >
                {queues.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Staff API Key
              <input
                type="password"
                disabled={busy}
                value={staffKey}
                onChange={(event) => {
                  refreshControl.invalidate();
                  setAuthenticated(false);
                  setStaffKey(event.target.value);
                  setQueue(null);
                }}
                placeholder="Enter your staff key"
                autoComplete="off"
                className="mt-2 w-full rounded-lg border border-slate-300 p-3"
              />
            </label>
          </div>

          <button
            onClick={() => void loadStaffQueue()}
            disabled={busy || !queueId}
            className="mt-5 rounded-lg bg-slate-900 px-5 py-3 font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {busy ? "Working..." : "Load / Refresh Queue"}
          </button>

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
                      void markServed(
                        queue.calledTicket!.ticketId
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
                  <p className="text-sm text-slate-500">
                    No waiting tickets.
                  </p>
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
                onClick={() => void callNext()}
                disabled={
                  busy ||
                  !!queue.calledTicket ||
                  queue.waitingCount === 0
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

        <p className="mt-8 text-xs text-slate-500">
          Development-only staff dashboard.
          Secure staff accounts and role-based permissions
          will be implemented later.
        </p>
      </div>
    </main>
  );
}
