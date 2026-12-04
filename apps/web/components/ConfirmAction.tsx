"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

// Inline confirmation keeps the consequence next to the affected record.
export function ConfirmAction({
  trigger,
  title,
  children,
  confirmLabel,
  keepLabel = "Keep account active",
  busy,
  onConfirm,
}: {
  trigger: string;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  keepLabel?: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) keepRef.current?.focus();
  }, [open]);
  function close() {
    if (busy) return;
    setOpen(false);
    queueMicrotask(() => triggerRef.current?.focus());
  }
  return (
    <div className="confirmation-action">
      {!open ? (
        <button
          ref={triggerRef}
          type="button"
          className="button button-danger"
          disabled={busy}
          aria-expanded={false}
          aria-controls={id}
          onClick={() => setOpen(true)}
        >
          {trigger}
        </button>
      ) : (
        <section
          id={id}
          className="confirmation"
          aria-labelledby={`${id}-title`}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close();
            }
          }}
        >
          <h3 id={`${id}-title`}>{title}</h3>
          <div className="confirmation-copy">{children}</div>
          <div className="confirmation-buttons">
            <button
              ref={keepRef}
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={close}
            >
              {keepLabel}
            </button>
            <button
              type="button"
              className="button button-destructive"
              disabled={busy}
              onClick={onConfirm}
            >
              {busy ? "Saving…" : confirmLabel}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
