import Link from "next/link";
import type { ReactNode } from "react";

export function AppShell({
  active,
  identity,
  children,
}: {
  active: "customer" | "staff";
  identity?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <div className="header-inner">
          <Link href="/" className="brand" aria-label="QueueLess home">
            <span className="brand-mark" aria-hidden="true">
              QL
            </span>
            <span>
              Queue<strong>Less</strong>
            </span>
          </Link>
          <nav className="main-nav" aria-label="Main navigation">
            <Link
              href="/"
              aria-current={active === "customer" ? "page" : undefined}
            >
              Customer
            </Link>
            <Link
              href="/staff"
              aria-current={active === "staff" ? "page" : undefined}
            >
              Staff
            </Link>
          </nav>
          {identity && <div className="staff-identity">{identity}</div>}
        </div>
      </header>
      <main id="main" tabIndex={-1} className="page-content">
        {children}
      </main>
      <footer className="app-footer">
        <span>QueueLess</span>
        <span>Your place. Less waiting at the desk.</span>
      </footer>
    </div>
  );
}

export function PageHeading({
  eyebrow,
  title,
  children,
  action,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {children && <div className="subtitle">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      className={`notice ${error ? "notice-error" : "notice-warning"}`}
      role={error ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

export function StatusBadge({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const tone = [
    "waiting",
    "called",
    "served",
    "cancelled",
    "unavailable",
    "open",
    "closed",
  ].includes(status)
    ? status
    : "neutral";
  return (
    <span className={`status-badge status-${tone}`}>{label ?? status}</span>
  );
}

export function PollingNote() {
  return (
    <span className="polling-note">
      <span aria-hidden="true" />
      Updates every 5 seconds
    </span>
  );
}
