"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Notice, PageHeading, StatusBadge } from "./AppShell";
import { ConfirmAction } from "./ConfirmAction";

type Account = {
  id: string;
  email: string;
  name: string;
  role: "STAFF" | "ADMIN";
  active: boolean;
  assignments: { queue: { slug: string } }[];
};
type Queue = { id: string; name: string };
type Request = <T>(
  path: string,
  method?: "GET" | "POST",
  body?: unknown,
  signal?: AbortSignal,
) => Promise<T>;
type Mutation = (
  path: string,
  body: unknown,
  success: string,
) => Promise<Account | null>;

export function StaffAccounts({
  request,
  queues,
}: {
  request: Request;
  queues: Queue[];
}) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);
  const headingRef = useRef<HTMLDivElement>(null);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const data = await request<Account[]>(
        "/staff/accounts",
        "GET",
        undefined,
        signal,
      );
      if (!signal?.aborted) {
        setAccounts(data);
        setLoaded(true);
      }
    },
    [request],
  );
  useEffect(() => {
    const abort = new AbortController();
    void request<Account[]>("/staff/accounts", "GET", undefined, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted) {
          setAccounts(data);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError("Cannot load staff accounts. Please retry.");
      });
    return () => abort.abort();
  }, [request]);

  const mutate: Mutation = async (path, body, success) => {
    if (pending.current) return null;
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await request<Account>(path, "POST", body);
      setMessage(success);
      try {
        await load();
      } catch {
        setError(
          "Your change was saved, but the account list could not reload. Refresh the list before making further changes.",
        );
      }
      return result;
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Cannot update account. Please retry.",
      );
      return null;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  function select(id: string | null) {
    setSelected(id);
    setMessage("");
    setError("");
    // On mobile the editor replaces the list; move keyboard focus to its heading.
    requestAnimationFrame(() => headingRef.current?.focus());
  }
  const account = accounts.find((account) => account.id === selected);
  return (
    <>
      <PageHeading
        eyebrow="Administrator workspace"
        title="Staff accounts"
        action={
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => select("new")}
          >
            Create staff account
          </button>
        }
      >
        Manage access and assign staff to the right queues.
      </PageHeading>
      {error && <Notice error>{error}</Notice>}
      {message && (
        <p className="success-message" role="status">
          {message}
        </p>
      )}
      <div className={`account-layout ${selected ? "editing" : ""}`}>
        <section className="account-directory" aria-label="Staff directory">
          <div className="section-heading">
            <h2>Staff directory</h2>
            <button
              className="text-button"
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                void load().catch(() =>
                  setError("Cannot refresh staff accounts. Please retry."),
                );
              }}
            >
              Refresh list
            </button>
          </div>
          {!loaded && !error && (
            <p className="loading-state" role="status">
              Loading staff accounts…
            </p>
          )}
          {loaded && !accounts.length && (
            <p className="empty-state">No staff accounts available.</p>
          )}
          <ul className="account-list">
            {accounts.map((account) => (
              <li
                key={account.id}
                className={selected === account.id ? "selected-account" : ""}
              >
                <div className="account-person">
                  <strong>{account.name}</strong>
                  <span>{account.email}</span>
                  <span>
                    {account.role === "ADMIN" ? "Administrator" : "Staff"}
                  </span>
                </div>
                <StatusBadge
                  status="neutral"
                  label={account.active ? "Active" : "Inactive"}
                />
                <p className="account-queues">
                  {account.role === "ADMIN"
                    ? "Access to all queues"
                    : account.assignments.length
                      ? account.assignments
                          .map(
                            (a) =>
                              queues.find((q) => q.id === a.queue.slug)?.name ??
                              a.queue.slug,
                          )
                          .join(", ")
                      : "No queues assigned"}
                </p>
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  aria-label={`Manage ${account.name}`}
                  onClick={() => select(account.id)}
                >
                  Manage
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="account-editor" aria-label="Account editor">
          {selected ? (
            <>
              <button
                type="button"
                className="text-button editor-back"
                disabled={busy}
                onClick={() => select(null)}
              >
                ← All staff accounts
              </button>
              <div ref={headingRef} tabIndex={-1} className="editor-heading">
                <h2>
                  {selected === "new"
                    ? "Create staff account"
                    : (account?.name ?? "Account unavailable")}
                </h2>
              </div>
              {(selected === "new" || account) && (
                <AccountEditor
                  key={selected}
                  account={account}
                  queues={queues}
                  busy={busy}
                  mutate={mutate}
                  onCreated={(id) => setSelected(id)}
                />
              )}
            </>
          ) : (
            <>
              <h2>Manage an account</h2>
              <p className="field-help">
                Choose a staff member to edit details, reset a password, or
                change queue assignments.
              </p>
            </>
          )}
        </section>
      </div>
    </>
  );
}

function AccountEditor({
  account,
  queues,
  busy,
  mutate,
  onCreated,
}: {
  account?: Account;
  queues: Queue[];
  busy: boolean;
  mutate: Mutation;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState(account?.name ?? "");
  const [email, setEmail] = useState(account?.email ?? "");
  const [role, setRole] = useState<"STAFF" | "ADMIN">(account?.role ?? "STAFF");
  const [password, setPassword] = useState("");
  const [assigned, setAssigned] = useState(
    account?.assignments.map((a) => a.queue.slug) ?? [],
  );
  const path = account
    ? `/staff/accounts/${encodeURIComponent(account.id)}`
    : "/staff/accounts";
  async function save(event: React.FormEvent) {
    event.preventDefault();
    const result = await mutate(
      path,
      {
        name,
        role,
        ...(!account ? { email, password } : password ? { password } : {}),
      },
      account
        ? "Account details saved."
        : "Staff account created. You can now assign queues.",
    );
    setPassword("");
    if (!account && result?.id) onCreated(result.id);
  }
  return (
    <>
      <form onSubmit={save}>
        <label className="form-field">
          Full name
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={busy}
            autoComplete="off"
          />
        </label>
        <label className="form-field">
          Email
          <input
            required
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={busy}
            readOnly={!!account}
            autoComplete="off"
          />
        </label>
        {account && (
          <p className="field-help">The account email cannot be changed.</p>
        )}
        <label className="form-field">
          Role
          <select
            value={role}
            onChange={(event) =>
              setRole(event.target.value as "STAFF" | "ADMIN")
            }
            disabled={busy}
          >
            <option value="STAFF">Staff</option>
            <option value="ADMIN">Administrator</option>
          </select>
        </label>
        <label className="form-field">
          {account ? "New password (optional)" : "Initial password"}
          <input
            type="password"
            required={!account}
            minLength={15}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy}
            aria-describedby="password-help"
          />
        </label>
        <p className="field-help" id="password-help">
          At least 15 characters.{" "}
          {account
            ? "Changing the role or password signs this person out."
            : "Share the initial password privately with the staff member."}
        </p>
        <div className="editor-actions">
          <button className="button button-primary" disabled={busy}>
            {busy
              ? "Saving…"
              : account
                ? "Save account details"
                : "Create account"}
          </button>
        </div>
      </form>
      {account && (
        <>
          <form
            className="editor-divider"
            onSubmit={(event) => {
              event.preventDefault();
              void mutate(
                `${path}/queues`,
                { queues: assigned },
                "Queue assignments saved.",
              );
            }}
          >
            {account.role === "ADMIN" ? (
              <>
                <h3>Queue access</h3>
                <p className="field-help">
                  Administrators can manage every queue. Individual assignments
                  apply to the staff role.
                </p>
              </>
            ) : (
              <>
                <fieldset className="queue-assignments" disabled={busy}>
                  <legend>Queue assignments</legend>
                  {queues.length ? (
                    queues.map((queue) => (
                      <label className="checkbox-field" key={queue.id}>
                        <input
                          type="checkbox"
                          checked={assigned.includes(queue.id)}
                          onChange={(event) =>
                            setAssigned((previous) =>
                              event.target.checked
                                ? [...previous, queue.id]
                                : previous.filter((id) => id !== queue.id),
                            )
                          }
                        />
                        {queue.name}
                      </label>
                    ))
                  ) : (
                    <p className="field-help">
                      No queues are available to assign.
                    </p>
                  )}
                </fieldset>
                <div className="editor-actions">
                  <button className="button" disabled={busy}>
                    Save queue assignments
                  </button>
                </div>
              </>
            )}
          </form>
          <div className="editor-divider">
            <h3>
              {account.active ? "Deactivate account" : "Inactive account"}
            </h3>
            <p className="field-help">
              {account.active
                ? "Deactivation ends existing sessions and blocks sign-in."
                : "Reactivation allows a new sign-in. Previous sessions remain revoked."}
            </p>
            <div className="editor-actions">
              {account.active ? (
                <ConfirmAction
                  trigger="Deactivate account"
                  title={`Deactivate ${account.name}?`}
                  confirmLabel="Yes, deactivate account"
                  busy={busy}
                  onConfirm={() =>
                    void mutate(
                      path,
                      { active: false },
                      "Account deactivated. Existing sessions have ended.",
                    )
                  }
                >
                  <p>
                    This person will be signed out and will lose access until
                    reactivated.
                  </p>
                </ConfirmAction>
              ) : (
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void mutate(
                      path,
                      { active: true },
                      "Account reactivated. A new sign-in is required.",
                    )
                  }
                >
                  Reactivate account
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
