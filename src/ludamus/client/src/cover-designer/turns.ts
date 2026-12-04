/**
 * Turns for work that finishes later than it starts, such as decoding a photo
 * or encoding a cover. `take()` hands out a check that holds until the next
 * `take()` or `skip()`, so work that finishes late can tell it was overtaken.
 */
export class Turns {
  private count = 0;

  take(): () => boolean {
    const mine = ++this.count;
    return () => mine === this.count;
  }

  /** Overtakes all work in flight without starting any. */
  skip(): void {
    this.count += 1;
  }
}
