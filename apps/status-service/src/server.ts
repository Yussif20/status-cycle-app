/**
 * The status service entry point — the composition root, and the only module
 * that reads the clock, the environment and the network at once.
 *
 * Everything below it is layered so that the pure part stays pure:
 * `status-machine.ts` is snapshot-in/snapshot-out, `status-store.ts` owns the
 * mutable snapshot and the timer but knows nothing about HTTP, and `routes.ts`
 * / `sse.ts` are the only Fastify-aware code. This file wires the three
 * together and does nothing else.
 */

import Fastify from 'fastify';

import { loadConfig } from './config.ts';
import { registerRoutes } from './routes.ts';
import { createStreamRegistry } from './sse.ts';
import { createStatusStore } from './status-store.ts';

// Before anything is constructed: a missing SERVICE_TOKEN or a typo'd
// STATUS_INTERVAL_MS should stop the process with a message a reviewer can act
// on, not boot a service that quietly misbehaves.
const config = loadConfig();

const app = Fastify({ logger: true });

// Constructed here rather than at import time because it arms its first timer
// immediately: boot state is `pending`, running, `nextChangeAt = now +
// intervalMs` (§2.7). A listener that throws is logged and skipped, so one dead
// socket cannot fail a POST that has already mutated state.
const store = createStatusStore({
  intervalMs: config.intervalMs,
  now: Date.now(),
  onListenerError: (error) => app.log.error(error),
});

const streams = createStreamRegistry(store);

await registerRoutes(app, { config, store, streams });

// `preClose`, not `onClose`: Fastify documents this hook for exactly the case
// of "Server-Sent Events streams that must be explicitly terminated", and it
// runs while the HTTP server is still listening. `onClose` fires after the wait
// for in-flight connections — which is the wait an open SSE stream would
// otherwise never end.
app.addHook('preClose', async () => {
  app.log.info({ streams: streams.size }, 'closing event streams');
  streams.closeAll();
  store.stop();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    app.close().then(
      () => process.exit(0),
      (error) => {
        app.log.error(error);
        process.exit(1);
      },
    );
  });
}

try {
  // 127.0.0.1, not localhost and not 0.0.0.0: the service is internal only and
  // the browser never reaches it directly (§2.5).
  await app.listen({ port: config.port, host: '127.0.0.1' });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
