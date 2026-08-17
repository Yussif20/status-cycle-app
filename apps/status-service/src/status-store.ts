/**
 * The live status: the snapshot, the scheduler that advances it, and the set of
 * subscribers to notify when it changes (SPEC.md §2.4, §2.7).
 *
 * This is the edge that `status-machine.ts` is deliberately free of. It holds
 * the mutable snapshot, reads the clock, and owns a timer — but it stays
 * framework-agnostic, so nothing here knows about Fastify or SSE. The machine
 * decides *what* the next snapshot is; this module decides *when* to ask.
 *
 * Two invariants hold:
 *
 * - **The scheduler is the only thing that advances the cycle.** Reads never
 *   mutate. `pause` and `resume` mutate, and they are the only other writers.
 * - **Every mutation re-arms.** `arm()` is called after each change and derives
 *   the timer purely from `nextChangeAt`, so there is no path that leaves a
 *   stale timeout pointing at an old deadline.
 */

import type { StatusSnapshot } from '@status-cycle/contract';

import {
  createSnapshot,
  pause as pauseSnapshot,
  resume as resumeSnapshot,
  stampServerTime,
  tick,
} from './status-machine.ts';

export type StatusListener = (snapshot: StatusSnapshot) => void;

export interface StatusStore {
  /** The current snapshot, stamped for sending. Does not advance the cycle. */
  read(now: number): StatusSnapshot;
  /** Freeze the cycle (§2.3). Idempotent, and synchronous by design (§2.8). */
  pause(now: number): StatusSnapshot;
  /** Continue from the captured remainder (§2.3). Idempotent and synchronous. */
  resume(now: number): StatusSnapshot;
  /** Listen for changes. Returns the unsubscribe. */
  subscribe(listener: StatusListener): () => void;
  /** Clear the pending timer and drop every subscriber. For shutdown. */
  stop(): void;
}

export interface StatusStoreOptions {
  intervalMs: number;
  /** Boot time. The first deadline is one interval after it (§2.7). */
  now: number;
  /** Reported when a subscriber throws. Wired to the Fastify logger at the edge. */
  onListenerError?: (error: unknown) => void;
}

/**
 * Node's timer ceiling. A longer delay overflows the 32-bit value and fires
 * *immediately*, which would turn the re-arm below into a hot loop for an absurd
 * `STATUS_INTERVAL_MS`. Clamping is safe because `fire` re-arms from the
 * absolute deadline on every wake, so a long wait just costs several segments.
 */
const MAX_TIMEOUT_MS = 2_147_483_647;

export function createStatusStore(options: StatusStoreOptions): StatusStore {
  const { intervalMs, now, onListenerError = (error) => console.error(error) } = options;

  const listeners = new Set<StatusListener>();
  let snapshot = createSnapshot(now, intervalMs);
  let timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Stamped once, so the SSE frame and the HTTP response that caused it carry
   * an identical `serverTime`. A listener that throws is logged and skipped:
   * one dead socket must not fail a `POST /pause` that has already mutated
   * state.
   */
  function broadcast(at: number): void {
    if (listeners.size === 0) return;

    const outgoing = stampServerTime(snapshot, at);
    for (const listener of listeners) {
      try {
        listener(outgoing);
      } catch (error) {
        onListenerError(error);
      }
    }
  }

  /**
   * Schedule the next transition from the absolute `nextChangeAt`, never from a
   * repeating interval (§2.4). Re-derived from scratch each time, so it is safe
   * to call after any change — including a pause, which simply leaves no timer.
   */
  function arm(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }

    if (!snapshot.isRunning || snapshot.nextChangeAt === null) return;

    const delay = Math.max(0, Date.parse(snapshot.nextChangeAt) - Date.now());
    timer = setTimeout(fire, Math.min(delay, MAX_TIMEOUT_MS));
  }

  /**
   * A wake-up. Node timers can fire a millisecond early; `tick` is then a no-op
   * by its own due-check, nothing is broadcast, and `arm` reschedules for the
   * remaining moment. A late wake is absorbed by `tick`'s catch-up instead, and
   * either way the next deadline stays on the original wall-clock grid.
   */
  function fire(): void {
    timer = undefined;

    const at = Date.now();
    const next = tick(snapshot, at);

    if (next !== snapshot) {
      snapshot = next;
      broadcast(at);
    }

    arm();
  }

  /**
   * Adopt a snapshot from the machine. The machine returns the input itself
   * when nothing happened (§2.8), so the reference check is what makes a second
   * pause cost no timer work and no broadcast while still answering `200`.
   */
  function commit(next: StatusSnapshot, at: number): StatusSnapshot {
    if (next !== snapshot) {
      snapshot = next;
      arm();
      broadcast(at);
    }

    return stampServerTime(snapshot, at);
  }

  arm();

  return {
    read: (at) => stampServerTime(snapshot, at),
    pause: (at) => commit(pauseSnapshot(snapshot, at), at),
    resume: (at) => commit(resumeSnapshot(snapshot, at), at),

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    stop() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      listeners.clear();
    },
  };
}
