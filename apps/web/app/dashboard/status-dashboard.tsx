'use client';

/**
 * The live dashboard (SPEC.md §2.10, §2.11).
 *
 * All of the state lives in `useStatusStream`; this file is what it looks like,
 * plus the one-second tick that drives the countdown.
 */

import { useEffect, useState } from 'react';

import type { StatusSnapshot, StatusValue } from '@status-cycle/contract';

import { signOutAction } from './actions';
import type { ConnectionState } from './use-status-stream';
import { useStatusStream } from './use-status-stream';

const STATUS_STYLES: Record<StatusValue, string> = {
  pending: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  accepted: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  blocked: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
};

const CONNECTION_LABELS: Record<ConnectionState, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
};

const CONNECTION_STYLES: Record<ConnectionState, string> = {
  connecting: 'border-slate-700 text-slate-400',
  live: 'border-emerald-500/40 text-emerald-300',
  reconnecting: 'border-amber-500/40 text-amber-300',
};

/**
 * `Math.ceil`, so the last visible second is `0:01` and `0:00` means the
 * transition is genuinely due rather than a second away.
 */
function formatRemaining(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000);

  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

interface StatusDashboardProps {
  initialSnapshot: StatusSnapshot | null;
  userEmail: string;
}

export function StatusDashboard({ initialSnapshot, userEmail }: StatusDashboardProps) {
  const {
    snapshot,
    connection,
    streamEnded,
    clockOffsetMs,
    pendingCommand,
    commandError,
    sendCommand,
    closeStream,
  } = useStatusStream(initialSnapshot);

  /**
   * §2.10: the countdown is recomputed from `nextChangeAt` on every tick and
   * never decremented locally. Chrome throttles timers in hidden tabs to
   * roughly once a minute, so a decrementing counter is badly wrong when a
   * background tab regains focus, while this self-corrects on its first tick.
   *
   * `null` until the effect runs, which is also what keeps the server and
   * client renders identical — `Date.now()` during SSR would not survive
   * hydration.
   */
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());

    const tick = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(tick);
  }, []);

  const live = connection === 'live';

  // While running, the remaining time is derived from the absolute timestamp
  // and the measured clock offset. While paused it is whatever the server froze
  // at pause (§2.3) — a number, not a countdown, because nothing is counting.
  const remainingMs =
    snapshot === null
      ? null
      : snapshot.isRunning
        ? snapshot.nextChangeAt === null || now === null
          ? null
          : Math.max(0, Date.parse(snapshot.nextChangeAt) - (now + clockOffsetMs))
        : snapshot.remainingMs;

  // §2.11: while disconnected the countdown is hidden, because it can no longer
  // be trusted. That also covers the `connecting` window before the first
  // client-side snapshot, when the offset is still 0 and the server-rendered
  // `serverTime` has absorbed the render and transfer delay.
  const showCountdown = live && remainingMs !== null && snapshot !== null;

  const controlsDisabled = snapshot === null || pendingCommand !== null || streamEnded;

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6 py-12">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-widest text-slate-400">Dashboard</p>
          <h1 className="mt-2 text-3xl font-semibold">Status Cycle</h1>
        </div>

        <form
          action={async () => {
            // §2.5: the client closes its EventSource explicitly on sign-out.
            // The effect cleanup would also fire on the unmount that follows the
            // redirect, but that is a race worth not having — the point is that
            // the stream never outlives the session that authorised it.
            closeStream();
            await signOutAction();
          }}
        >
          <button
            type="submit"
            className="rounded-md border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:border-slate-500 hover:text-slate-100"
          >
            Sign out
          </button>
        </form>
      </div>

      {/* §2.11: the last known status stays on screen while disconnected, but
          visibly de-emphasised, so a stale value is never mistaken for a live
          one. */}
      <div
        className={`rounded-lg border border-slate-800 bg-slate-900/60 p-6 transition-opacity ${
          live ? 'opacity-100' : 'opacity-40'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-slate-400">Current status</p>

            {snapshot === null ? (
              <p className="mt-2 text-2xl font-semibold text-slate-500">—</p>
            ) : (
              <p
                className={`mt-2 inline-block rounded-md border px-3 py-1 font-mono text-2xl font-semibold ${STATUS_STYLES[snapshot.status]}`}
              >
                {snapshot.status}
              </p>
            )}
          </div>

          {/* Running vs paused, in words as well as colour — §1 asks for this to
              be unambiguous at a glance, and a coloured dot alone is not. */}
          <div className="text-right">
            <p className="text-sm text-slate-400">Cycle</p>
            <p className="mt-2 flex items-center justify-end gap-2 text-lg font-medium">
              <span
                aria-hidden="true"
                className={`inline-block h-2.5 w-2.5 rounded-full ${
                  snapshot?.isRunning ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {snapshot === null ? 'Unknown' : snapshot.isRunning ? 'Running' : 'Paused'}
            </p>
          </div>
        </div>

        <div className="mt-6 h-14">
          {showCountdown ? (
            <>
              <div className="flex items-baseline justify-between gap-4">
                <p className="text-sm text-slate-400">
                  {snapshot.isRunning ? 'Next change in' : 'Frozen at'}
                </p>
                <p className="font-mono text-xl tabular-nums text-slate-100">
                  {formatRemaining(remainingMs)}
                </p>
              </div>

              {/* §3 carries `intervalMs` so the countdown can be shown as a
                  proportion; this is its only consumer. */}
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full rounded-full ${snapshot.isRunning ? 'bg-slate-400' : 'bg-amber-500/60'}`}
                  style={{
                    width: `${Math.min(100, Math.max(0, (remainingMs / snapshot.intervalMs) * 100))}%`,
                  }}
                />
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-500">
              {streamEnded
                ? 'Countdown unavailable — the live connection has ended.'
                : 'Countdown hidden until the live connection is established.'}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* §2.10: one control, its label derived purely from server state. No
            optimistic toggle — the click disables it and the next snapshot is
            what changes the label. */}
        {snapshot !== null && !snapshot.isRunning ? (
          <button
            type="button"
            onClick={() => sendCommand('resume')}
            disabled={controlsDisabled}
            className="rounded-md bg-slate-100 px-4 py-2 font-medium text-slate-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pendingCommand === 'resume' ? 'Resuming…' : 'Resume'}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => sendCommand('pause')}
            disabled={controlsDisabled}
            className="rounded-md bg-slate-100 px-4 py-2 font-medium text-slate-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pendingCommand === 'pause' ? 'Pausing…' : 'Pause'}
          </button>
        )}

        {streamEnded ? null : (
          <span
            className={`rounded-full border px-3 py-1 text-xs font-medium uppercase tracking-widest ${CONNECTION_STYLES[connection]}`}
          >
            {CONNECTION_LABELS[connection]}
          </span>
        )}
      </div>

      {commandError === null ? null : (
        <p role="alert" className="text-sm text-rose-400">
          {commandError}
        </p>
      )}

      {/* The terminal state. Reached only after the reconnect attempts in
          `use-status-stream.ts` are spent, which in practice means the session
          expired in a tab left open. Saying so beats "reconnecting" forever.

          A plain anchor, not `next/link`: a full page load re-runs the guard in
          `proxy.ts`, and `/login` bounces straight back to `/dashboard` if a
          session does exist — so this one link self-diagnoses either way. */}
      {streamEnded ? (
        <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
          <p className="font-medium text-amber-200">The live connection has ended.</p>
          <p className="mt-1 text-sm text-amber-200/80">
            Your session has most likely expired. The status above is the last one received and is no
            longer updating.
          </p>
          <a
            href="/login"
            className="mt-3 inline-block rounded-md border border-amber-500/40 px-3 py-1.5 text-sm text-amber-100 hover:border-amber-400 hover:text-white"
          >
            Sign in again
          </a>
        </div>
      ) : null}

      <p className="text-sm text-slate-500">
        Signed in as <span className="font-mono text-slate-400">{userEmail}</span>
      </p>
    </main>
  );
}
