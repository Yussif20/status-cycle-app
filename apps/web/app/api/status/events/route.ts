/**
 * `GET /api/status/events` → the service's SSE stream (SPEC.md §2.2, §3).
 *
 * §2.2 chose SSE and was explicit that the cost lands here, on this one file.
 * All three of the failure modes it names are handled below, in order.
 *
 * The stream itself is a byte-for-byte pass-through. The service already frames
 * `event: status`, sends a full snapshot on connect, heartbeats `: ping` every
 * 15 seconds and caps the connection at 30 minutes; none of that is re-derived
 * here, and nothing is buffered, parsed or rewritten. Fan-out is 1:1 — one
 * upstream connection per browser connection (§3). A single shared upstream
 * fanned out inside Next.js is fragile across dev-server module reloads and
 * buys nothing at this scale.
 */

import { auth } from '@/auth';
import { serviceFetch, unauthorized } from '@/lib/status-service';

export const dynamic = 'force-dynamic';

// See the note in `../status/route.ts` on why this export is set even though
// Next 16 already defaults to it.
export const runtime = 'nodejs';

/** Exactly the four headers §3 names, matching `apps/status-service/src/sse.ts`. */
const SSE_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

/**
 * A valid, empty, immediately-finished SSE response.
 *
 * This is the non-obvious part of the file, and it is what makes §6's "killing
 * the service … recovers on restart with no manual refresh" true.
 *
 * `EventSource` has two very different reactions to a failed connection. A
 * transport-level failure or a closed stream makes it *reconnect*, on its own
 * timer, forever. But a response whose status is not 200, or whose
 * `Content-Type` is not `text/event-stream`, makes it *fail the connection*:
 * `readyState` goes to CLOSED, `error` fires once, and it never tries again.
 *
 * So the intuitive answer — 502 when the service is unreachable — would
 * permanently kill the stream the first time the service blinked, and the tab
 * would sit on "reconnecting" until someone refreshed it. Ending a valid stream
 * instead puts the browser in the case it does retry, at its own cadence. No
 * `retry:` field is sent; the service does not send one either, and the browser
 * default is already the right order of magnitude.
 *
 * The 401 above is the deliberate exception. That one *should* be terminal: an
 * expired session will not repair itself, and the client says so rather than
 * retrying against a route that can never answer.
 */
function endedStream(): Response {
  return new Response('', { status: 200, headers: SSE_HEADERS });
}

export async function GET(request: Request): Promise<Response> {
  // §2.2 failure mode 3: this route returns 401 rather than redirecting, and
  // `proxy.ts`'s matcher is a positive list so it never touches this path.
  const session = await auth();

  if (!session?.user) return unauthorized();

  let upstream: Response;

  try {
    // §2.2 failure mode 1: `request.signal` aborts when the client disconnects,
    // which cancels this fetch and drops the upstream connection with it.
    // Without it, every closed tab and every refresh leaks a live stream.
    upstream = await serviceFetch('/events', {
      signal: request.signal,
      headers: { Accept: 'text/event-stream' },
    });
  } catch (error) {
    if (!request.signal.aborted) {
      console.error('[status proxy] GET /events could not reach the service.', error);
    }

    return endedStream();
  }

  if (!upstream.ok || upstream.body === null) {
    // Almost always a 401 from the service, meaning SERVICE_TOKEN disagrees
    // between the two apps. The browser just sees a stream that ended, so this
    // log is the only place that says why — without it the misconfiguration
    // looks identical to the service being down.
    console.error(`[status proxy] GET /events upstream returned ${upstream.status}.`);
    void upstream.body?.cancel();

    return endedStream();
  }

  const reader = upstream.body.getReader();

  const stream = new ReadableStream<Uint8Array>({
    /**
     * §2.2 failure mode 2: when the upstream dies, close the client stream.
     *
     * Both exits from this pull call `controller.close()`. That matters for the
     * error exit in particular: a stream that is silently held open means
     * `EventSource` never fires `error`, never reconnects, and the tab looks
     * connected forever. Letting the rejection propagate would also end the
     * response — Next destroys the socket on a pipe error — but closing here is
     * the difference between behaviour that happens to work and behaviour the
     * handler guarantees.
     *
     * Reading one chunk per pull rather than looping keeps the stream's own
     * backpressure intact, so a slow client cannot make this route buffer.
     */
    async pull(controller) {
      try {
        const { done, value } = await reader.read();

        if (done) {
          controller.close();
          return;
        }

        controller.enqueue(value);
      } catch (error) {
        if (!request.signal.aborted) {
          console.error('[status proxy] the /events upstream ended unexpectedly.', error);
        }

        controller.close();
      }
    },

    /** The client hung up: drop the upstream connection with it. */
    cancel(reason) {
      void reader.cancel(reason);
    },
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}
