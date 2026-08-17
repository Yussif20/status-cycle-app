/**
 * The wire contract between the status service and the web app (SPEC.md §3).
 *
 * Source-only: no build step, consumed straight from TypeScript by tsx and by
 * Next.js via transpilePackages. Keep this module erasable-syntax-only — no
 * enum, no namespace — because unit tests import it and `node --test` strips
 * types rather than compiling them.
 */

/** Cycle order. The union below derives from it, so there is one source of truth. */
export const STATUS_CYCLE = ['pending', 'accepted', 'blocked'] as const;

export type StatusValue = (typeof STATUS_CYCLE)[number];

/**
 * The complete state, never a delta. Every state-returning endpoint and every
 * SSE event carries this exact shape, so no consumer branches on it, and
 * updates stay idempotent and order-insensitive.
 */
export interface StatusSnapshot {
  status: StatusValue;
  isRunning: boolean;
  /** ISO timestamp of the next transition. Null while paused. */
  nextChangeAt: string | null;
  /** Frozen remainder in ms, captured at pause. Null while running. */
  remainingMs: number | null;
  /** Configured cycle length, so the UI can render the countdown as a proportion. */
  intervalMs: number;
  /** ISO timestamp at send time, for client clock-offset correction (§2.4). */
  serverTime: string;
}
