// Coordinate reads with mutations without storing any credentials.
export class QueueRefresh {
  private controller: AbortController | null = null;
  private pending: Promise<void> | null = null;
  actionPending = false;

  invalidate() {
    this.controller?.abort();
  }

  async refresh(task: (signal: AbortSignal) => Promise<void>) {
    if (this.actionPending) return;
    if (this.pending) return this.pending;
    const controller = new AbortController();
    this.controller = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    const pending = Promise.resolve().then(() => task(signal));
    this.pending = pending;
    try {
      await pending;
    } finally {
      if (this.pending === pending) {
        this.pending = null;
        this.controller = null;
      }
    }
  }

  beginAction() {
    this.actionPending = true;
    this.invalidate();
    return () => { this.actionPending = false; };
  }

  async waitForRead() {
    await this.pending;
  }
}

// Dependency injection keeps visibility and scheduling behavior testable.
export function startQueuePolling(
  refresh: () => void,
  invalidate: () => void,
  page: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'> = document,
  schedule: typeof setInterval = setInterval,
  unschedule: typeof clearInterval = clearInterval,
) {
  const tick = () => { if (!page.hidden) refresh(); };
  const visibility = () => { if (page.hidden) invalidate(); else tick(); };
  const timer = schedule(tick, 5000);
  page.addEventListener('visibilitychange', visibility);
  return () => {
    unschedule(timer);
    page.removeEventListener('visibilitychange', visibility);
    invalidate();
  };
}

export function retainIfEqual<T>(previous: T, next: T): T {
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}
