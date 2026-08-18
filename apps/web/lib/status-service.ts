/**
 * The only module in `apps/web` that knows the status service exists
 * (SPEC.md §2.5).
 *
 * The browser never talks to the service directly: it has no CORS
 * configuration, and `SERVICE_TOKEN` must not reach the client. Everything the
 * web app sends upstream goes through here, so there is exactly one place that
 * holds the base URL and the shared secret, and exactly one place to look when
 * the two apps disagree about either.
 *
 * Server-only by construction rather than by the `server-only` package — that
 * would be a new dependency. What keeps it honest is that the only importers
 * are route handlers and a server component, and `auth` is imported here, which
 * cannot be bundled for the browser anyway.
 */

import type { StatusSnapshot } from '@status-cycle/contract';

import { auth } from '@/auth';

/**
 * Read a required variable, or fail with something a reviewer can act on.
 * Same contract, and deliberately the same wording, as `required` in `auth.ts`
 * and `loadConfig` in `apps/status-service/src/config.ts`.
 *
 * Neither of these gets a default. `STATUS_SERVICE_URL` has an obvious-looking
 * one, but a default that silently disagreed with `STATUS_SERVICE_PORT` would
 * produce connection-refused errors pointing at the wrong port, which is a far
 * worse half-hour than a named missing key. `SERVICE_TOKEN` has no safe default
 * at all.
 */
function required(name: string): string {
  const value = process.env[name];

  if (value === undefined || value === '') {
    throw new Error(
      `${name} is not set. It is in .env.example — if your .env predates the ` +
        'status proxy, copy the line across by hand, because `npm run setup` ' +
        'never overwrites an existing .env.',
    );
  }

  return value;
}

// Read at module scope, so a missing key fails the build and every request
// rather than waiting to surface as a broken dashboard.
const SERVICE_URL = required('STATUS_SERVICE_URL').replace(/\/+$/, '');
const SERVICE_TOKEN = required('SERVICE_TOKEN');

/** The service's own paths (SPEC.md §3), mirrored 1:1 under `/api/status/*`. */
export type ServicePath = '/status' | '/pause' | '/resume' | '/events';

interface ServiceRequestInit {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  /**
   * Always `request.signal` from the calling route handler (§2.2). Without it
   * every closed tab and every refresh leaks a live upstream connection — which
   * matters most for `/events`, where the connection is long-lived by design.
   */
  signal?: AbortSignal;
}

/**
 * A fetch against the status service with the shared secret attached.
 *
 * `headers` is a plain record rather than `HeadersInit` on purpose: the union
 * includes `Headers` and tuple arrays, neither of which survives the spread
 * below, and there is no caller here that needs them.
 */
export function serviceFetch(path: ServicePath, init: ServiceRequestInit = {}): Promise<Response> {
  return fetch(`${SERVICE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: { ...init.headers, 'x-service-token': SERVICE_TOKEN },
    signal: init.signal,

    // §3's payload is a live snapshot; caching it would be caching the clock.
    // `dynamic = 'force-dynamic'` on the routes implies this too — it is stated
    // here as well so the guarantee survives a route that forgets the export.
    cache: 'no-store',
  });
}

/**
 * 401, never a redirect.
 *
 * §2.2 turns on this: a 302 to /login makes `EventSource` fetch HTML, fail to
 * parse, and reconnect in a hot loop — a failure that looks like a server
 * problem and is not. The page guard in `proxy.ts` deliberately does not match
 * `/api/status/*`, so this is the only thing standing between an unauthenticated
 * caller and the service.
 */
export function unauthorized(): Response {
  return Response.json({ error: 'Unauthorized' }, { status: 401 });
}

/**
 * The whole body of the three JSON proxy routes: check the session, forward,
 * pass the answer back untouched.
 *
 * The upstream status is preserved rather than normalised, so a 401 from the
 * service — the *other* of §2.5's two distinct checks, meaning the token is
 * wrong — arrives as a 401 and not as a generic failure.
 */
export async function proxySnapshot(
  request: Request,
  path: Exclude<ServicePath, '/events'>,
  method: 'GET' | 'POST',
): Promise<Response> {
  const session = await auth();

  if (!session?.user) return unauthorized();

  let upstream: Response;

  try {
    upstream = await serviceFetch(path, { method, signal: request.signal });
  } catch (error) {
    // An aborted signal means the client navigated away and nothing is waiting
    // for this response. That is the healthy path, not a fault worth logging.
    if (!request.signal.aborted) {
      console.error(`[status proxy] ${method} ${path} could not reach the service.`, error);
    }

    return Response.json({ error: 'Status service unavailable' }, { status: 502 });
  }

  return new Response(await upstream.text(), {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * The server-rendered first paint (§3: `GET /status` is "used only for the
 * server-rendered first paint").
 *
 * Never throws. A dead service at render time should give a dashboard that says
 * it is connecting, not an error page — the client's `EventSource` fills the
 * state in as soon as the service is back, which is exactly the recovery §6
 * asks to be observable.
 */
export async function readSnapshot(): Promise<StatusSnapshot | null> {
  try {
    const upstream = await serviceFetch('/status');

    if (!upstream.ok) {
      console.error(`[status proxy] GET /status for the first paint returned ${upstream.status}.`);
      return null;
    }

    return (await upstream.json()) as StatusSnapshot;
  } catch (error) {
    console.error('[status proxy] GET /status for the first paint could not reach the service.', error);
    return null;
  }
}
