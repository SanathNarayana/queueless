"use client";

import { useEffect, useRef } from "react";
import { ConfirmAction } from "./ConfirmAction";
import { PollingNote, StatusBadge } from "./AppShell";
import type { TicketDetails } from "./QueueCard";

const messages: Record<string, [string, string]> = {
  waiting: [
    "You’re in line.",
    "Your position updates as people ahead leave the waiting queue.",
  ],
  called: [
    "It’s your turn.",
    "Please go to the service desk and show your ticket number.",
  ],
  served: [
    "Your visit is complete.",
    "Thank you. You can dismiss this ticket when you’re ready.",
  ],
  cancelled: [
    "You’ve left the queue.",
    "This ticket no longer holds a place. Joining again creates a new ticket number.",
  ],
  unavailable: [
    "Browser access is unavailable.",
    "This browser can no longer view or manage the saved ticket.",
  ],
};

export default function TicketCard({
  queueId,
  queueName,
  ticketId,
  focusAfterJoin,
  ticket,
  busy,
  cancelling,
  onCancel,
  onForget,
}: {
  queueId: string;
  queueName: string;
  ticketId: string;
  focusAfterJoin: boolean;
  ticket?: TicketDetails;
  busy: boolean;
  cancelling: boolean;
  onCancel: (queueId: string, ticketId: string) => void;
  onForget: (queueId: string) => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusAfterJoin) headingRef.current?.focus();
  }, [focusAfterJoin]);
  const state = ticket?.status ?? "loading";
  const [title, description] = messages[state] ?? [
    "Checking your ticket…",
    "Your saved reference is here. Current details are not yet available; we’ll retry automatically.",
  ];
  const number =
    ticket?.ticketNumber == null
      ? "—"
      : `#${String(ticket.ticketNumber).padStart(3, "0")}`;
  const waiting = state === "waiting";
  return (
    <article
      className={`ticket-card ticket-${state}`}
      aria-label={`Your ticket for ${queueName}`}
    >
      <div className="ticket-top">
        <h2 ref={headingRef} tabIndex={-1}>
          {queueName}
        </h2>
        <span role="status" aria-live="polite">
          <StatusBadge
            status={state}
            label={
              state === "unavailable"
                ? "Access unavailable"
                : state === "loading"
                  ? "Checking"
                  : state
            }
          />
        </span>
      </div>
      <div className="ticket-summary">
        <div>
          <p className="ticket-number-label">Your ticket number</p>
          <p className="ticket-number">{number}</p>
        </div>
        <dl className="ticket-metrics">
          <div>
            <dt>Queue position</dt>
            <dd>{waiting ? (ticket?.position ?? "—") : "—"}</dd>
          </div>
          <div>
            <dt>People ahead</dt>
            <dd>{waiting ? (ticket?.peopleAhead ?? "—") : "—"}</dd>
          </div>
          {!waiting && (
            <div className="ticket-metric-note">
              <dt className="sr-only">Position information</dt>
              <dd>
                {state === "called"
                  ? "No longer waiting in line."
                  : ["served", "cancelled"].includes(state)
                    ? "Position no longer applies."
                    : "Current details are unavailable."}
              </dd>
            </div>
          )}
        </dl>
      </div>
      <div className="ticket-message">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      <div className="ticket-actions">
        {waiting && (
          <ConfirmAction
            trigger={cancelling ? "Cancelling…" : "Cancel ticket"}
            title={`Cancel ticket ${number}?`}
            keepLabel="Keep my place"
            confirmLabel="Yes, cancel ticket"
            busy={busy}
            onConfirm={() => onCancel(queueId, ticketId)}
          >
            <p>
              You will lose your place at {queueName}. Joining again creates a
              new ticket number.
            </p>
          </ConfirmAction>
        )}
        {state === "called" && (
          <p>Keep this ticket open until your visit is complete.</p>
        )}
        {["served", "cancelled", "unavailable"].includes(state) && (
          <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() => onForget(queueId)}
          >
            {state === "unavailable"
              ? "Remove saved reference"
              : "Dismiss ticket"}
          </button>
        )}
        {state !== "unavailable" && <PollingNote />}
      </div>
      {state === "unavailable" && (
        <p className="ticket-access-note">
          Removing the reference does not cancel the ticket.
        </p>
      )}
      <details className="ticket-help">
        <summary>Ticket reference & browser access</summary>
        <p className="ticket-reference">
          Reference: <code>{ticketId}</code>
        </p>
        <p>
          Refreshing keeps your ticket while the guest session remains valid.
          Clearing cookies or session expiry ends access. There is no sign-in or
          ticket recovery. Staff can process existing tickets, but cannot
          restore browser access.
        </p>
      </details>
    </article>
  );
}
