/**
 * The `GET /events` stream (SPEC.md §2.5, §3).
 *
 * One upstream connection per browser connection — fan-out is 1:1 pass-through
 * (§3), so this module holds no shared stream and no replay buffer. Each
 * connection subscribes to the store and unsubscribes when it goes away.
 *
 * Three properties the rest of the service depends on:
 *
 * - **Writes never throw.** The store calls listeners *synchronously* inside
 *   `POST /pause`, so a socket that died between the last event and this one
 *   must not turn a successful mutation into a 500. Every write goes through
 *   `write()`, which returns early once the response is finished.
 * - **`close()` is idempotent.** Client disconnect, the 30-minute cap and
 *   shutdown can all race; whichever arrives first wins and the rest are no-ops.
 * - **Shutdown can reach every open stream.** Fastify's `forceCloseConnections`
 *   defaults to `"idle"`, and a live SSE socket is never idle — without
 *   `closeAll()` an open browser tab makes `app.close()` hang forever. That is
 *   what the registry exists for, not tidiness.
 */

import type { FastifyReply, FastifyRequest } from 'fastify';

import type { StatusSnapshot } from '@status-cycle/contract';

import type { StatusStore } from './status-store.ts';

/**
 * `: ping` cadence (§3). `setInterval` is right here and does not contradict
 * §2.4 — that decision is about *transitions* drifting off a wall-clock grid,
 * and a liveness comment has no deadline to drift from.
 */
const HEARTBEAT_MS = 15_000;

/**
 * Hard stream lifetime (§2.5). The proxy route checks the session once at
 * connect, so an unbounded stream would outlive the session that authorised it.
 * `EventSource` reconnects on its own and re-authenticates.
 */
const MAX_STREAM_MS = 30 * 60_000;

/** Exactly the four headers §3 names. `no-transform` keeps proxies from buffering. */
const SSE_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

export interface StreamRegistry {
  /** Take over the socket and start streaming. Never returns a body to Fastify. */
  open(request: FastifyRequest, reply: FastifyReply): void;
  /** End every open stream. Call before `app.close()` or it will hang. */
  closeAll(): void;
  /** Open stream count. Handy in the logs on shutdown. */
  readonly size: number;
}

export function createStreamRegistry(store: StatusStore): StreamRegistry {
  const open = new Set<() => void>();

  return {
    open(request, reply) {
      // Claim the socket: Fastify stops trying to send a response, skips the
      // remaining lifecycle, and cancels any handler timeout that would
      // otherwise fire on a response this long.
      reply.hijack();

      const res = reply.raw;
      let closed = false;

      function write(chunk: string): void {
        if (closed || res.writableEnded || res.destroyed) return;
        res.write(chunk);
      }

      /**
       * One SSE frame. Named `status` so clients use `addEventListener`, not
       * `onmessage`, and deliberately carrying **no `id:` line** — every message
       * is a full snapshot, so there is nothing a `Last-Event-ID` replay could
       * usefully do (§3).
       */
      function send(snapshot: StatusSnapshot): void {
        write(`event: status\ndata: ${JSON.stringify(snapshot)}\n\n`);
      }

      function close(): void {
        if (closed) return;
        closed = true;

        clearInterval(heartbeat);
        clearTimeout(lifetime);
        unsubscribe();
        open.delete(close);
        res.end();
      }

      // Registered before the first write, so a client that vanishes during the
      // handshake still tears the subscription down. Node emits `close`
      // asynchronously, so the bindings below are always initialised by the
      // time this can fire.
      request.raw.on('close', close);

      res.writeHead(200, SSE_HEADERS);

      // Immediately, before subscribing: this is what makes a reconnect
      // self-healing and removes any "reconnected but stale" reconciliation
      // on the client (§3).
      send(store.read(Date.now()));

      // The store stamps `serverTime` at broadcast time and skips broadcasting
      // entirely when the machine returned its input by reference, so an
      // already-paused `POST /pause` produces no frame here (§2.8).
      const unsubscribe = store.subscribe(send);

      const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);
      const lifetime = setTimeout(close, MAX_STREAM_MS);

      open.add(close);
    },

    closeAll() {
      // Copied first: each `close` removes itself from the set as it runs.
      for (const close of [...open]) close();
    },

    get size() {
      return open.size;
    },
  };
}
