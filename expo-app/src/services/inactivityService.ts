export class InactivityMonitor {
  private timeoutMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private onTimeout: () => void;
  private active = false;

  constructor(onTimeout: () => void, timeoutMs: number = 5 * 60 * 1000) {
    this.onTimeout = onTimeout;
    this.timeoutMs = timeoutMs;
  }

  start(): void {
    this.active = true;
    this.reset();
  }

  stop(): void {
    this.active = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  reset(): void {
    if (!this.active) return;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      if (this.active) {
        this.onTimeout();
      }
    }, this.timeoutMs);
  }
}
