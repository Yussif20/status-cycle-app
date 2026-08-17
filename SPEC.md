# SPEC — Status Cycle App

Technical test for Community Jameel. Written before any code, to fix the
decisions that would otherwise get made by accident.

**Revision 2** — amended after a planning review with the AI agent. See §8 for
what changed and why.

---

## 1. Requirements (as given)

**Next.js frontend**
- Login / logout.
- Display the current status received from the backend service.
- Update the displayed status when it changes.
- Let the logged-in user pause and resume the automatic status changes.
- Clearly show whether the cycle is currently running or paused.

**Status service**
- A separate service that owns a status.
- Cycles automatically every minute: `pending -> accepted -> blocked -> pending -> ...`
- Continues until paused from the frontend.
- While paused, the status does not change.
- On resume, automatic changes continue.

---

## 2. Decisions

### 2.1 The service is the only source of truth

The status value and the timer both live in the status service. The frontend
never runs its own cycle timer and never computes the next status.

Reason: with a client-side timer, two open tabs drift apart within a few
cycles, and a page refresh restarts the cycle. Neither is acceptable for a
value described as global.

### 2.2 Transport: SSE for updates, REST for commands

SSE is chosen. Native `EventSource`, automatic reconnect, plain HTTP, no extra
dependency, and the update traffic really is one-way.

**Why push rather than poll.** Not because polling is laggy: §2.4 publishes
`nextChangeAt`, so a polling client could schedule a fetch at exactly the
moment of a transition. Scheduled changes are the easy case for every
transport.

The reason to push is **pause and resume**. Those are unscheduled, they
originate in another tab, and there is no timestamp a client could use to
anticipate them. A polling client would keep rendering a live countdown for a
cycle that is already frozen, for up to a full poll interval. That is the
requirement SSE is buying.

Two things reinforce the choice:

- `EventSource` cannot set request headers. Because §2.5 puts the stream behind
  a same-origin Next.js route, it authenticates by cookie. Talking to the
  service directly would have forced a token into the query string. §2.2 and
  §2.5 support each other.
- WebSocket would mean a server, a client, a heartbeat and hand-written
  reconnect logic, all to carry two occasional POSTs that HTTP already carries.

**The cost, and where it lands.** Entirely on the proxy route, and these are
designed for up front rather than patched later:

1. The route handler passes `request.signal` into the upstream fetch. Without
   it, every closed tab and every refresh leaks a live upstream connection.
2. If the upstream dies, the handler closes the client stream rather than
   holding it open. A silently held-open stream means `EventSource` never fires
   `error`, never reconnects, and the tab looks connected forever.
3. Middleware must not redirect `/api/status/*`. A 302 to `/login` makes
   `EventSource` fetch HTML, fail to parse, and reconnect immediately in a hot
   loop. Middleware guards pages; the route handlers return 401.

Pause and resume are ordinary `POST` requests. If this ever needed low-latency
bidirectional traffic, this is the point where it would move to WebSocket.

### 2.3 Pause semantics: the remaining time carries over

If the cycle is paused with 20 seconds left before the next transition, then
resuming gives 20 seconds, not a fresh full interval.

Reason: that is what a pause button means to a user. Restarting the interval on
resume is easier to implement but silently changes behaviour in a way nobody
asked for.

Implementation: the service stores `nextChangeAt` as an absolute timestamp. On
pause it stores `remainingMs = Math.max(0, nextChangeAt - now)`. On resume it
sets `nextChangeAt = now + remainingMs`, and if `remainingMs <= 0` it
transitions immediately rather than scheduling a zero-length timer.

### 2.4 Transitions are driven by timestamps, not by `setInterval`

`setInterval(fn, 60000)` accumulates drift over a long run. Transitions are
scheduled against wall-clock timestamps and re-armed after each change.

The service sends both `nextChangeAt` and `serverTime` to clients, so the UI
can render a countdown, and correct for clock offset, without ever being the
authority on when the change happens.

### 2.5 The browser never talks to the status service directly

The status service is not exposed to the browser. Next.js route handlers act as
a thin proxy: they verify the session, then forward to the service using a
shared secret held server-side.

- One origin, so no CORS configuration.
- No service token reaches the browser.
- `POST /pause` and `POST /resume` cannot be called by an unauthenticated
  client, which the requirements imply but do not state.

**Two distinct checks, not one.** The Next.js endpoints reject a missing
session. The status service endpoints reject a missing secret. Either can fail
independently and both are verified separately in §6.

The secret travels in an `x-service-token` header. A missing or wrong value
returns `401`. `GET /health` is exempt.

**Stream lifetime.** The route checks the session once at connect, so a stream
opened before expiry would otherwise outlive the session. The service closes
any SSE stream after 30 minutes; `EventSource` reconnects and re-authenticates
automatically. The client also closes its `EventSource` explicitly on sign-out.

Cost: the SSE stream is proxied through a Next.js route handler rather than
consumed directly. This works with App Router streaming responses, but it is
real extra code and is the main price paid for this decision.

### 2.6 Auth: Auth.js v5 credentials provider

Specifically **Auth.js v5 (`next-auth@beta`)**, not v4. The two differ
substantially for the App Router, and "NextAuth credentials provider" no longer
identifies a single library.

One seeded user, credentials read from environment variables, password stored
hashed. JWT session strategy, so no database. A single `auth.ts` shared by
server components, route handlers and middleware. Middleware protects the
dashboard route and redirects to `/login`.

This is deliberately the smallest thing that is still a real login rather than
a hardcoded password comparison.

### 2.7 State is in memory

The service holds status in memory. On boot it starts at `pending`, running,
with `nextChangeAt = now + intervalMs`. A restart resets to that.

This is a scope decision, not an oversight. For more than one service instance,
or for state that must survive a deploy, the state and the timer would move to
Redis with a single scheduler holding a lock. That is out of scope here.

### 2.8 Pause and resume are idempotent

Pausing an already-paused cycle returns the current state with `200`, not an
error. Same for resume. Two users clicking at the same moment must not produce
a failure.

What makes this hold: **no `await` inside the read-modify-write of the
pause/resume handler.** Node is single-threaded, so with no await point the two
requests serialise and the second short-circuits on `isRunning === false`. An
awaited log write or persistence call would reintroduce interleaving, so that
constraint is part of the decision, not an implementation detail.

### 2.9 The interval is configurable

`STATUS_INTERVAL_MS` defaults to `60000`. A reviewer can set it to `3000` and
watch three transitions in ten seconds instead of waiting three minutes.

### 2.10 The UI never guesses

No optimistic updates. The status badge and the button labels derive purely
from server state; on click the button disables until the next snapshot
arrives. Optimistically toggling a local boolean would let one tab's guess race
another tab's snapshot, and the disabled window is imperceptible in practice.

The countdown is recomputed from `nextChangeAt` on every tick and never
decremented locally. Chrome throttles timers in hidden tabs to roughly once a
minute, so a decrementing counter is badly wrong when a background tab regains
focus, while a timestamp-derived one self-corrects on its first tick.

Clock offset is computed as `serverTime - Date.now()` at snapshot receipt, but
never from the server-rendered payload, whose `serverTime` was captured before
hydration and would absorb the render and transfer delay. Offset stays 0 until
the first client-side snapshot lands.

### 2.11 Connection state is explicit

The client tracks `connecting | live | reconnecting`. While disconnected the
last known status stays on screen but visibly de-emphasised, and the countdown
is hidden, because it can no longer be trusted.

This exists so that "recovers rather than getting stuck" in §6 is something a
reviewer can actually observe.

---

## 3. API contract

Base: status service, internal only.

### One payload shape, always

Every state-returning endpoint and every SSE event carries the complete state,
never a delta. Both `nextChangeAt` and `remainingMs` are always present, with
`null` for whichever is inactive, so no consumer needs to branch on shape.

```json
{
  "status": "pending" | "accepted" | "blocked",
  "isRunning": true,
  "nextChangeAt": "2026-08-17T12:34:56.000Z",
  "remainingMs": null,
  "intervalMs": 60000,
  "serverTime": "2026-08-17T12:34:26.000Z"
}
```

When paused, `nextChangeAt` is `null` and `remainingMs` holds the frozen
remainder. `intervalMs` is included so the UI can render the countdown as a
proportion; it has no other consumer.

Because every message is a full snapshot rather than a transition, updates are
idempotent and order-insensitive. That single property is what makes the
multi-tab and refresh cases in §6 work without reconciliation logic.

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/status` | Current state. Used only for the server-rendered first paint. |
| `POST` | `/pause` | Freeze the cycle. Idempotent. Returns the new snapshot. |
| `POST` | `/resume` | Continue the cycle. Idempotent. Returns the new snapshot. |
| `GET` | `/events` | SSE stream. |
| `GET` | `/health` | Liveness only. No UI consumer, exempt from the token, used for manual verification. |

Next.js exposes the same paths under `/api/status/*`, session-guarded.

### `/events` specifics

- A full snapshot is sent immediately on connect. This makes reconnect
  self-healing and removes any "reconnected but stale" reconciliation code.
- Events are named `status`, so clients use `addEventListener('status')`, not
  `onmessage`.
- A `: ping` comment every 15 seconds, so half-open connections are detected
  and idle timeouts do not fire.
- **No `id:` and no `Last-Event-ID` handling.** There is no event history worth
  replaying when every message is a full snapshot, and leaving it unspecified
  invites a replay buffer that serves no purpose.
- Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache,
  no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`. The route
  sets `dynamic = 'force-dynamic'` and `runtime = 'nodejs'`.
- Fan-out is 1:1 pass-through, one upstream connection per browser connection.
  A single shared upstream fanned out inside Next.js is fragile across
  dev-server module reloads and buys nothing at this scale.

---

## 4. Repo layout

```
status-cycle-app/
├─ package.json              workspaces: ["apps/*", "packages/*"]
├─ tsconfig.base.json        strict: true, shared compilerOptions
├─ .env                      gitignored, the one file a reviewer edits
├─ .env.example              committed
├─ README.md                 how to run locally
├─ SPEC.md                   this file
├─ PROCESS.md                how the work was done, and where the AI was wrong
├─ ai-history/               exported AI agent transcripts, in order
├─ packages/
│  └─ contract/              shared payload types, source-only, no build step
└─ apps/
   ├─ web/                   Next.js App Router, TypeScript
   └─ status-service/        Fastify, TypeScript
```

Three decisions embedded in this layout:

- **`packages/contract` has no build step.** Its `exports` points straight at
  `src/index.ts`; `tsx` reads TypeScript directly and Next.js needs
  `transpilePackages`. This avoids workspace build-ordering entirely. The
  payload shape is consumed in four places, which is enough to justify a shared
  package rather than four hand-copied interfaces.
- **A single root `.env`, injected with `dotenv-cli`.** `STATUS_INTERVAL_MS`
  and the shared secret must agree across both apps, and two separate env files
  is the most likely way a reviewer's first run breaks.
- **`concurrently`, not `npm run --workspaces dev`.** npm runs workspace
  scripts sequentially, so with two long-running dev servers the second never
  starts. `-k` makes one crash bring both down rather than leaving a half-dead
  system.

`npm run dev` at the root starts both apps.

---

## 5. Out of scope

Named explicitly so their absence is a decision rather than a gap.

- Multiple users, roles, or per-user status.
- A database or any persistence across restart.
- Deployment, CI, and containers. There is no compose file.
- Rate limiting, audit log, observability.
- Internationalisation, theming, and responsive polish beyond usable.
- **Testing beyond unit tests on the state machine.** No route tests, no E2E.
  The state machine carries the logic §2.3 and §2.8 depend on and is testable
  without a server; everything else is verified by hand against §6.

---

## 6. Acceptance criteria

Checked by hand before submitting.

- [ ] Logging out and back in works; the dashboard is unreachable when logged out.
- [ ] Status advances `pending -> accepted -> blocked -> pending` on the configured interval.
- [ ] The displayed status updates without a manual refresh.
- [ ] Running vs paused is unambiguous at a glance.
- [ ] Pause stops the cycle; the status is unchanged after three intervals.
- [ ] Resume continues from the remaining time, not from a fresh interval.
- [ ] **Two tabs agree:** identical status and running/paused state on the next frame after the event, countdowns within 1s of each other.
- [ ] A refresh mid-cycle shows the correct status and a correct countdown.
- [ ] A refresh while paused stays paused with the remaining time preserved, and resume honours it.
- [ ] **Killing the service** flips the UI to `reconnecting`, keeps the last status visible but de-emphasised, hides the countdown, and recovers on restart with no manual refresh.
- [ ] `POST /pause` twice in a row does not error.
- [ ] `POST /api/status/pause` with no session cookie returns 401.
- [ ] `POST /pause` on the service with no `x-service-token` returns 401.
- [ ] Unit tests pass: cycle order, tick while paused is a no-op, pause captures the remainder, resume restores it, double pause is a no-op, pause at the timer boundary.
- [ ] `README.md` gets a clean machine running from zero.
- [ ] `PROCESS.md` and `ai-history/` are present, complete, and contain no secrets.

---

## 7. Open questions

None blocking after the planning review. The decision most likely to change
first is §2.7: if the state had to survive a restart, or if more than one
service instance were expected, in-memory state and the in-process scheduler
are what would move.

---

## 8. Revision history

**Revision 2** — amended after a planning review, before implementation.

- §2.2 rewritten. The original justification rejected polling as laggy or
  wasteful, which was wrong: `nextChangeAt` is published, so a poller could
  time its fetch exactly. The real reason to push is that pause and resume are
  unscheduled and originate in another tab. The three proxy failure modes were
  added.
- §2.3, §2.7, §2.8 gained the edge cases and the constraint that make them
  hold: the `Math.max(0, …)` clamp, the boot state, and the no-`await` rule.
- §2.5 named the header, the failure status, the `/health` exemption, the
  stream lifetime cap, and split "authenticated" into the two separate checks
  it actually is.
- §2.6 pinned the Auth.js major version, since v4 and v5 differ substantially
  for the App Router.
- §2.10 and §2.11 added. Both are UI correctness decisions that were implied
  but unwritten, and §2.11 is what makes "recovers rather than getting stuck"
  observable.
- §3 replaced a conditionally polymorphic payload with one always-present
  shape, and specified snapshot-on-connect, event naming, heartbeat, and the
  explicit absence of `Last-Event-ID`.
- §4 added `packages/contract` and recorded the two run-experience decisions
  that determine whether a reviewer's first run works.
- §5 closed the testing gap, so the absence of E2E tests reads as a decision.
- §6 split the auth criterion in two, gave the two-tab criterion a tolerance,
  made the recovery criterion observable, and added the process deliverables.
