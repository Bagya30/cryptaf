export class InactivityMonitor {
  private timeoutMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private onTimeout: () => void;
  private active = false;
  private lastActivityAtMs: number = Date.now();
  private nowFn: () => number;

  constructor(
    onTimeout: () => void,
    timeoutMs: number = 5 * 60 * 1000,
    nowFn: () => number = () => Date.now()
  ) {
    this.onTimeout = onTimeout;
    this.timeoutMs = timeoutMs;
    this.nowFn = nowFn;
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
    this.lastActivityAtMs = this.nowFn();
    this.scheduleTimer(this.timeoutMs);
  }

  /**
   * Call on AppState 'active' resume so backgrounded elapsed time is enforced
   * rather than silently resetting the inactivity deadline.
   */
  checkElapsed(): boolean {
    if (!this.active) return false;
    const elapsed = this.nowFn() - this.lastActivityAtMs;
    if (elapsed >= this.timeoutMs) {
      this.stop();
      this.onTimeout();
      return true;
    }
    this.scheduleTimer(Math.max(1, this.timeoutMs - elapsed));
    return false;
  }

  private scheduleTimer(delayMs: number): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      if (this.active) {
        const elapsed = this.nowFn() - this.lastActivityAtMs;
        if (elapsed >= this.timeoutMs) {
          this.stop();
          this.onTimeout();
        } else {
          this.scheduleTimer(this.timeoutMs - elapsed);
        }
      }
    }, delayMs);
  }
}
