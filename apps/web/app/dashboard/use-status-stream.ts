'use client';

/**
 * The dashboard's whole client-side model: the SSE subscription, the connection
 * state, and the two commands (SPEC.md §2.2, §2.10, §2.11).
 *
 * Everything the spec has an opinion about lives here, away from the markup, so
 * the rules are readable in one place rather than scattered through JSX.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { StatusSnapshot } from '@status-cycle/contract';

/** §2.11's three states, exactly as named. */
export type ConnectionState = 'connecting' | 'live' | 'reconnecting';

export type Command = 'pause' | 'resume';

/**
 * How many times this hook re-creates an `EventSource` that the browser has
 * given up on, and how long it waits before each.
 *
 * The browser handles ordinary disconnects itself, on its own timer, forever —
 * including a dead status service, because the proxy route answers that with a
 * valid stream that ends rather than an error status. So `readyState === CLOSED`
 * here means the proxy route *rejected* the request, and in practice that means
 * a 401: the session is gone. No number of retries fixes that.
 *
 * These three exist for the causes that are not a 401 — a malformed response, a
 * dev-server hiccup — which would otherwise turn one transient failure into a
 * permanent dead end. After them the hook stops completely and says so, because
 * a tab that shows "reconnecting" forever while hammering a route that can never
 * answer is worse than one that admits the session ended.
 */
const RECONNECT_DELAYS_MS = [3_000, 6_000, 12_000];

interface StatusStream {
  snapshot: StatusSnapshot | null;
  connection: ConnectionState;
  /** The retries above are spent. Terminal: nothing further is requested. */
  streamEnded: boolean;
  clockOffsetMs: number;
  pendingCommand: Command | null;
  commandError: string | null;
  sendCommand: (command: Command) => void;
  closeStream: () => void;
}

export function useStatusStream(initialSnapshot: StatusSnapshot | null): StatusStream {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [streamEnded, setStreamEnded] = useState(false);
  const [pendingCommand, setPendingCommand] = useState<Command | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);

  /**
   * §2.10: the offset stays 0 until the first client-side snapshot lands, and
   * is never taken from the server-rendered payload — that one's `serverTime`
   * was captured before hydration and would absorb the render and transfer
   * delay, baking the wrong correction in permanently. `initialSnapshot` is
   * therefore seeded into `snapshot` above but deliberately not into this.
   */
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const closeStreamRef = useRef<() => void>(() => {});

  /**
   * The single writer for incoming server state.
   *
   * Both the SSE frames and the pause/resume responses come through here,
   * because §3 makes every message a complete snapshot — never a delta — so
   * they are idempotent and order-insensitive and need no reconciliation.
   *
   * Applying the command's own response is not an optimistic update: it is
   * server state, and it is what makes the idempotent case work. An
   * already-paused `POST /pause` returns 200 with a snapshot but broadcasts no
   * SSE frame, so without this the button would stay disabled with nothing
   * coming to release it.
   */
  const applySnapshot = useCallback((next: StatusSnapshot) => {
    const serverTime = Date.parse(next.serverTime);

    setSnapshot(next);
    setPendingCommand(null);

    // A NaN here would poison every countdown from now on, so a malformed
    // timestamp leaves the previous offset alone rather than replacing it.
    if (Number.isFinite(serverTime)) setClockOffsetMs(serverTime - Date.now());
  }, []);

  useEffect(() => {
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;

    function stop() {
      stopped = true;
      clearTimeout(retryTimer);
      source?.close();
      source = null;
    }

    // Exposed so sign-out can close the stream explicitly (§2.5), rather than
    // leaving it to the unmount that follows the redirect.
    closeStreamRef.current = stop;

    function connect() {
      if (stopped) return;

      const es = new EventSource('/api/status/events');
      source = es;

      es.onopen = () => {
        attempt = 0;
        setConnection('live');
      };

      // §3 names the events `status`, so this is `addEventListener`, not
      // `onmessage` — an unnamed-message handler would never fire. The cast is
      // because `EventSourceEventMap` only knows the three built-in names, so a
      // custom one widens the listener's parameter back to `Event`.
      es.addEventListener('status', (event) => {
        try {
          applySnapshot(JSON.parse((event as MessageEvent<string>).data) as StatusSnapshot);
        } catch (error) {
          console.error('[dashboard] could not parse a status frame.', error);
        }
      });

      es.onerror = () => {
        if (stopped) return;

        setConnection('reconnecting');

        // Still CONNECTING means the browser is retrying on its own timer.
        // Leave it alone — a second EventSource here would double the load and
        // fix nothing.
        if (es.readyState !== EventSource.CLOSED) return;

        // CLOSED is terminal for this EventSource: the browser rejected the
        // response outright and will not try again. See RECONNECT_DELAYS_MS.
        es.close();

        const delay = RECONNECT_DELAYS_MS[attempt];

        if (delay === undefined) {
          stop();
          setStreamEnded(true);
          return;
        }

        attempt += 1;
        retryTimer = setTimeout(connect, delay);
      };
    }

    connect();

    return stop;
  }, [applySnapshot]);

  /**
   * §2.10: no optimistic updates. This sets no local status and toggles no
   * local boolean — it disables the button and waits for the server to say what
   * happened. One tab guessing would race another tab's snapshot, and the
   * disabled window is imperceptible in practice.
   */
  const sendCommand = useCallback(
    (command: Command) => {
      setPendingCommand(command);
      setCommandError(null);

      void (async () => {
        try {
          const response = await fetch(`/api/status/${command}`, { method: 'POST' });

          if (!response.ok) throw new Error(`the server answered ${response.status}`);

          applySnapshot((await response.json()) as StatusSnapshot);
        } catch (error) {
          console.error(`[dashboard] ${command} failed.`, error);

          // Releasing the button on failure matters: without it a single failed
          // request leaves the only control permanently disabled, since the
          // snapshot that would have released it is never coming.
          setPendingCommand(null);
          setCommandError(`Could not ${command} the cycle. The status shown is unchanged.`);
        }
      })();
    },
    [applySnapshot],
  );

  const closeStream = useCallback(() => closeStreamRef.current(), []);

  return {
    snapshot,
    connection,
    streamEnded,
    clockOffsetMs,
    pendingCommand,
    commandError,
    sendCommand,
    closeStream,
  };
}
