"use client";
import { useCallback, useEffect, useRef, useState } from "react";
type Account = {
  id: string;
  email: string;
  name: string;
  role: "STAFF" | "ADMIN";
  active: boolean;
  assignments: { queue: { slug: string } }[];
};
type Request = <T>(
  path: string,
  method?: "GET" | "POST",
  body?: unknown,
  signal?: AbortSignal,
) => Promise<T>;
export function StaffAccounts({
  request,
  queues,
}: {
  request: Request;
  queues: { id: string; name: string }[];
}) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [message, setMessage] = useState("");
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const data = await request<Account[]>(
        "/staff/accounts",
        "GET",
        undefined,
        signal,
      );
      if (!signal?.aborted) setAccounts(data);
    },
    [request],
  );
  useEffect(() => {
    const abort = new AbortController();
    void request<Account[]>("/staff/accounts", "GET", undefined, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted) setAccounts(data);
      })
      .catch(() => {
        if (!abort.signal.aborted) setMessage("Cannot load staff accounts.");
      });
    return () => abort.abort();
  }, [request]);
  async function change(path: string, body: unknown) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await request(path, "POST", body);
      await load();
      setMessage("Staff account updated.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Cannot update account.",
      );
    } finally {
      setPassword("");
      setBusy(false);
      pending.current = false;
    }
  }
  return (
    <section className="mt-6 space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-slate-900">Staff accounts</h2>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void change("/staff/accounts", { email, name, password });
        }}
      >
        <label className="text-sm text-slate-700">
          Staff name
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={busy}
            className="ml-3 rounded border border-slate-300 p-2"
          />
        </label>
        <label className="text-sm text-slate-700">
          Staff email
          <input
            required
            type="email"
            autoComplete="off"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={busy}
            className="ml-3 rounded border border-slate-300 p-2"
          />
        </label>
        <label className="text-sm text-slate-700">
          Initial password
          <input
            required
            type="password"
            minLength={15}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy}
            className="ml-3 rounded border border-slate-300 p-2"
          />
        </label>
        <button
          disabled={busy}
          className="w-fit rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
        >
          Create staff account
        </button>
      </form>
      {message && (
        <p role="status" className="text-sm text-slate-700">
          {message}
        </p>
      )}
      {accounts.map((account) => (
        <div
          key={account.id}
          className="space-y-2 border-t border-slate-200 pt-4 text-sm text-slate-700"
        >
          <p>
            {account.name} · {account.email} · {account.role} ·{" "}
            {account.active ? "Active" : "Inactive"}
          </p>
          <button
            disabled={busy}
            className="text-blue-600 disabled:opacity-50"
            onClick={() =>
              void change(`/staff/accounts/${account.id}`, {
                active: !account.active,
              })
            }
          >
            {account.active ? "Deactivate" : "Reactivate"}
          </button>
          {account.role === "STAFF" && (
            <fieldset disabled={busy} className="flex flex-wrap gap-3">
              <legend>Assigned queues (saved immediately)</legend>
              {queues.map((queue) => (
                <label key={queue.id}>
                  <input
                    type="checkbox"
                    checked={account.assignments.some(
                      (a) => a.queue.slug === queue.id,
                    )}
                    onChange={(event) => {
                      const assigned = account.assignments.map(
                        (a) => a.queue.slug,
                      );
                      void change(`/staff/accounts/${account.id}/queues`, {
                        queues: event.target.checked
                          ? [...assigned, queue.id]
                          : assigned.filter((id) => id !== queue.id),
                      });
                    }}
                  />{" "}
                  {queue.name}
                </label>
              ))}
            </fieldset>
          )}
          <details>
            <summary>Manage account</summary>
            <form
              className="mt-2 flex flex-wrap gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const password = data.get("password");
                void change(`/staff/accounts/${account.id}`, {
                  name: data.get("name"),
                  role: data.get("role"),
                  ...(password ? { password } : {}),
                });
                event.currentTarget.reset();
              }}
            >
              <label>
                Name{" "}
                <input
                  name="name"
                  defaultValue={account.name}
                  required
                  disabled={busy}
                  className="rounded border p-2"
                />
              </label>
              <label>
                Role{" "}
                <select
                  name="role"
                  defaultValue={account.role}
                  disabled={busy}
                  className="rounded border p-2"
                >
                  <option>STAFF</option>
                  <option>ADMIN</option>
                </select>
              </label>
              <label>
                New password{" "}
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={15}
                  disabled={busy}
                  className="rounded border p-2"
                />
              </label>
              <button disabled={busy} className="text-blue-600">
                Save account
              </button>
            </form>
          </details>
        </div>
      ))}
    </section>
  );
}
