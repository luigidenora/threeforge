/**
 * Fixed-step accumulator: the simulation advances in equal steps whatever the frame rate, and
 * long frames are clamped to `maxSubSteps` so a stall never triggers a spiral of catch-up steps.
 */
export class FixedStepLoop {
  public readonly step: number;
  public readonly maxSubSteps: number;
  private _accumulator = 0;

  public constructor(step: number, maxSubSteps: number) {
    if (!(step > 0) || !Number.isFinite(step)) throw new RangeError('"step" must be a positive finite number.');
    if (!Number.isInteger(maxSubSteps) || maxSubSteps < 1) throw new RangeError('"maxSubSteps" must be a positive integer.');

    this.step = step;
    this.maxSubSteps = maxSubSteps;
  }

  /** Fraction of a step left in the accumulator, for interpolating rendered state. */
  public get alpha(): number {
    return this._accumulator / this.step;
  }

  /** Adds `delta` seconds and returns how many fixed steps to run now. */
  public advance(delta: number): number {
    const budget = this.step * this.maxSubSteps;

    this._accumulator = Math.min(this._accumulator + Math.max(0, delta), budget);

    let steps = 0;

    while (this._accumulator >= this.step) {
      this._accumulator -= this.step;
      steps++;
    }

    return steps;
  }

  public reset(): void {
    this._accumulator = 0;
  }
}
