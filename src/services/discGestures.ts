type Timer = ReturnType<typeof setTimeout>;
type PendingTap = { x: number; y: number; timer: Timer };

/** Drag handling stays with the carousel. This gate dispatches at most one tap action. */
export class DiscGestures {
  private pending?: PendingTap;
  private hold?: Timer;
  private active = false;
  private second = false;
  private held = false;

  down(x: number, y: number, onHold?: () => void) {
    this.second = !!this.pending && Math.hypot(this.pending.x - x, this.pending.y - y) <= 40;
    clearTimeout(this.pending?.timer);
    this.pending = undefined;
    this.active = true;
    this.held = false;
    clearTimeout(this.hold);
    if (onHold) this.hold = setTimeout(() => {
      this.active = false;
      this.held = true;
      onHold();
    }, 520);
  }

  get consumed() { return this.held; }

  cancel() {
    clearTimeout(this.hold);
    clearTimeout(this.pending?.timer);
    this.pending = undefined;
    this.active = false;
  }

  up(x: number, y: number, single: () => void, double?: () => void) {
    clearTimeout(this.hold);
    if (!this.active) return;
    this.active = false;
    if (!double) return single();
    if (this.second) return double();
    this.pending = { x, y, timer: setTimeout(() => {
      this.pending = undefined;
      single();
    }, 260) };
  }
}
