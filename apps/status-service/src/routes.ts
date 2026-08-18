/**
 * The HTTP surface (SPEC.md §3), and the shared-secret check that guards it
 * (§2.5).
 *
 * `/health` is registered on the root instance and everything else inside an
 * encapsulated plugin that owns the guard hook. The exemption is then
 * *structural*: a route added to the guarded scope later cannot forget the
 * token, and no `request.url === '/health'` string test has to stay correct as
 * paths change.
 *
 * The three snapshot routes are deliberately **synchronous handlers**. §2.8
 * requires no `await` inside the read-modify-write of pause and resume, and a
 * handler that is not `async` cannot acquire one by accident — the constraint
 * is enforced by the shape of the function rather than by remembering it.
 */

import type { FastifyInstance } from 'fastify';

import type { ServiceConfig } from './config.ts';
import type { StreamRegistry } from './sse.ts';
import type { StatusStore } from './status-store.ts';

export interface RouteDeps {
  config: ServiceConfig;
  store: StatusStore;
  streams: StreamRegistry;
}

export async function registerRoutes(
  app: FastifyInstance,
  { config, store, streams }: RouteDeps,
): Promise<void> {
  // Liveness only, and the one endpoint exempt from the token (§3). Outside the
  // guarded scope below, so the exemption is visible in the structure.
  app.get('/health', async () => ({ status: 'ok' }));

  await app.register(async (guarded) => {
    guarded.addHook('onRequest', async (request, reply) => {
      const token = request.headers['x-service-token'];

      // The `typeof` arm covers Node collapsing a repeated header into an
      // array. `loadConfig` guarantees `serviceToken` is a non-empty string, so
      // an absent header can never compare equal. A plain `!==` rather than a
      // timing-safe compare: §5 puts hardening out of scope, and the secret
      // never leaves the server anyway.
      if (typeof token !== 'string' || token !== config.serviceToken) {
        return reply.code(401).send({ error: 'Unauthorized' });
      }
    });

    // Every one of these returns the complete snapshot, never a delta (§3),
    // stamped by the store with `serverTime` at the moment the handler ran.
    guarded.get('/status', (_request, reply) => {
      reply.send(store.read(Date.now()));
    });

    // Idempotent (§2.8): the whole read-modify-write and the broadcast happen
    // synchronously inside `store.pause` before this returns, so two clients
    // clicking at once serialise and the second short-circuits on
    // `isRunning === false` rather than erroring.
    guarded.post('/pause', (_request, reply) => {
      reply.send(store.pause(Date.now()));
    });

    // Idempotent in the same way, and note this one can legitimately change
    // `status`: resuming a cycle paused at its boundary transitions immediately
    // instead of arming a zero-length timer (§2.3).
    guarded.post('/resume', (_request, reply) => {
      reply.send(store.resume(Date.now()));
    });

    // Hijacks the socket; nothing is returned to Fastify. See `sse.ts`.
    guarded.get('/events', (request, reply) => {
      streams.open(request, reply);
    });
  });
}
