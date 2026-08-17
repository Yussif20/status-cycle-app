/**
 * The status state machine (SPEC.md §2.3, §2.4, §2.8).
 *
 * Pure and framework-agnostic on purpose: every function takes a snapshot plus
 * a `now` in epoch milliseconds and returns a snapshot. No `Date.now()`, no
 * timers, no Fastify, no I/O — those live at the edges that call this. That is
 * what makes SPEC §5's "unit tests on the state machine, nothing else" a
 * workable scope.
 *
 * Erasable syntax only: `node --test` type-strips this module rather than
 * compiling it, so `enum`, `namespace` and parameter properties would fail at
 * run time. `erasableSyntaxOnly` in tsconfig.base.json enforces that.
 *
 * Two conventions hold throughout:
 *
 * - **A no-op returns the input snapshot itself**, not a copy. Idempotency
 *   (§2.8) is then observable by reference, and a caller can skip broadcasting
 *   when nothing changed.
 * - **Nothing here writes `serverTime`.** §3 defines it as the timestamp at
 *   send time, so `stampServerTime` is its single writer and the edges call it
 *   immediately before serialising.
 */

import { STATUS_CYCLE, type StatusSnapshot, type StatusValue } from '@status-cycle/contract';

/** The status `steps` positions later in the cycle. Wraps. */
export function advanceStatus(status: StatusValue, steps: number): StatusValue {
  const index = STATUS_CYCLE.indexOf(status);
  return STATUS_CYCLE[(index + steps) % STATUS_CYCLE.length];
}

/** The next status in the cycle: `pending -> accepted -> blocked -> pending`. */
export function nextStatus(status: StatusValue): StatusValue {
  return advanceStatus(status, 1);
}

/**
 * Boot state (§2.7): `pending`, running, first change one interval out. A
 * restart resets to this, which is a scope decision rather than an oversight.
 */
export function createSnapshot(now: number, intervalMs: number): StatusSnapshot {
  return {
    status: STATUS_CYCLE[0],
    isRunning: true,
    nextChangeAt: new Date(now + intervalMs).toISOString(),
    remainingMs: null,
    intervalMs,
    serverTime: new Date(now).toISOString(),
  };
}

/**
 * Stamp the snapshot with its send time (§3). The only writer of `serverTime`,
 * so the clock offset the client derives from it (§2.10) measures the transfer
 * and nothing else.
 */
export function stampServerTime(snapshot: StatusSnapshot, now: number): StatusSnapshot {
  return { ...snapshot, serverTime: new Date(now).toISOString() };
}

/**
 * Advance the cycle if a transition is due at `now`. A no-op while paused, and
 * a no-op before `nextChangeAt`.
 *
 * When several intervals have elapsed — a blocked event loop, a machine woken
 * from sleep — this catches up in one step rather than firing repeatedly.
 * `nextChangeAt` stays on the original wall-clock grid, which is the drift-free
 * property §2.4 exists for, and comes back in the future rather than in the
 * past.
 */
export function tick(snapshot: StatusSnapshot, now: number): StatusSnapshot {
  if (!snapshot.isRunning || snapshot.nextChangeAt === null) return snapshot;

  const dueAt = Date.parse(snapshot.nextChangeAt);
  if (now < dueAt) return snapshot;

  // A non-positive interval would make the division meaningless; step once.
  const steps =
    snapshot.intervalMs > 0 ? 1 + Math.floor((now - dueAt) / snapshot.intervalMs) : 1;

  return {
    ...snapshot,
    status: advanceStatus(snapshot.status, steps),
    nextChangeAt: new Date(dueAt + steps * snapshot.intervalMs).toISOString(),
  };
}

/**
 * Freeze the cycle, keeping the time left before the next transition (§2.3).
 * Idempotent: pausing an already-paused cycle returns it untouched (§2.8).
 *
 * The `Math.max(0, …)` clamp matters at the boundary — a pause landing on or
 * after `nextChangeAt`, before the scheduler has ticked, must record 0 rather
 * than a negative remainder that `resume` would read as time still owed.
 */
export function pause(snapshot: StatusSnapshot, now: number): StatusSnapshot {
  if (!snapshot.isRunning) return snapshot;

  const dueAt = snapshot.nextChangeAt === null ? now : Date.parse(snapshot.nextChangeAt);

  return {
    ...snapshot,
    isRunning: false,
    nextChangeAt: null,
    remainingMs: Math.max(0, dueAt - now),
  };
}

/**
 * Continue the cycle from the remainder captured at pause, not from a fresh
 * interval (§2.3). Idempotent: resuming a running cycle returns it untouched
 * (§2.8).
 *
 * **This can change `status`.** §2.3 requires that a resume with no time left
 * transitions immediately rather than arming a zero-length timer, so resuming a
 * cycle paused at its boundary advances the status and starts a full interval.
 * Restoring `nextChangeAt = now + remainingMs` and handing the result to `tick`
 * makes that fall out of the ordinary due-check — one code path, no special
 * case — but it does mean `resume` is not purely a running/paused toggle.
 */
export function resume(snapshot: StatusSnapshot, now: number): StatusSnapshot {
  if (snapshot.isRunning) return snapshot;

  const restored: StatusSnapshot = {
    ...snapshot,
    isRunning: true,
    nextChangeAt: new Date(now + (snapshot.remainingMs ?? 0)).toISOString(),
    remainingMs: null,
  };

  return tick(restored, now);
}
