import Fastify from 'fastify';

const port = Number(process.env.STATUS_SERVICE_PORT ?? 4000);

const app = Fastify({ logger: true });

// Liveness only, and exempt from the shared-secret check (SPEC.md §3).
// This is the placeholder route; status, pause, resume and events land later.
app.get('/health', async () => ({ status: 'ok' }));

try {
  await app.listen({ port, host: '127.0.0.1' });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
