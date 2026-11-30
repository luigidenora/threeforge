import type { App } from './app';

/**
 * A unit of behavior plugged into the app. Every hook is optional; the app calls them in
 * registration order: init once, then per frame beginFrame, fixedUpdate (0..n times), update,
 * render, endFrame. dispose runs in reverse order.
 */
export interface System {
  readonly name: string;
  /** Creates resources. Awaited before the first frame. */
  init?(app: App): Promise<void> | void;
  /** First thing in the frame (timers, input sampling). */
  beginFrame?(): void;
  /** Fixed-step simulation: physics, gameplay that must be deterministic. */
  fixedUpdate?(step: number): void;
  /** Variable-step update; `alpha` is the fixed-step interpolation factor in [0, 1). */
  update?(delta: number, elapsed: number, alpha: number): void;
  /** Takes over rendering (post-processing). Return true when the frame was rendered. */
  render?(): boolean;
  /** Last thing in the frame. */
  endFrame?(): void;
  /** Canvas size in CSS pixels changed. */
  resize?(width: number, height: number): void;
  /** Releases what init created. */
  dispose?(): void;
}
