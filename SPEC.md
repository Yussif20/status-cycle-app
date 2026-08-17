# SPEC — Status Cycle App

Technical test for Community Jameel. Written before any code, to fix the
decisions that would otherwise get made by accident.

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
value that is described as global.

### 2.2 Transport: SSE for updates, REST for commands

| Option | Verdict |
|---|---|
| Polling | Simplest, but either laggy (5s poll) or wasteful (1s poll). |
| WebSocket | Bidirectional, but the only client-to-server messages are two rare commands. |
| **SSE** | **Chosen.** One-way push is exactly the shape of this problem. Native `EventSource`, built-in reconnect, plain HTTP, no extra dependency. |

Pause and resume are ordinary `POST` requests. If the app later needed
low-latency bidirectional traffic, this is the point where it would move to
WebSocket.

### 2.3 Pause semantics: the remaining time carries over

If the cycle is paused with 20 seconds left before the next transition, then
resuming gives 20 seconds, not a fresh full interval.

Reason: that is what a pause button means to a user. The alternative (restart
the interval on resume) is easier to implement but silently changes behaviour
in a way nobody asked for.

Implementation: the service stores `nextChangeAt` as an absolute timestamp.
On pause it stores `remainingMs = nextChangeAt - now`. On resume it sets
`nextChangeAt = now + remainingMs`.

### 2.4 Transitions are driven by timestamps, not by `setInterval`

`setInterval(fn, 60000)` accumulates drift over a long run. Transitions are
scheduled against wall-clock timestamps and re-armed after each change.

The service sends both `nextChangeAt` and `serverTime` to clients, so the UI
can render a countdown, and correct for clock offset, without ever being the
authority on when the change happens.

### 2.5 The browser never talks to the status service directly

The status service is not exposed to the browser. Next.js route handlers act
as a thin proxy: they verify the session, then forward to the service using a
shared secret held server-side.

- One origin, so no CORS configuration.
- No service token reaches the browser.
- `POST /pause` and `POST /resume` cannot be called by an unauthenticated
  client, which the requirements imply but do not state.

Cost: the SSE stream has to be proxied through a Next.js route handler rather
than consumed directly. This works with App Router streaming responses, but it
is real extra code and is the main price paid for this decision.

### 2.6 Auth: NextAuth credentials provider

One seeded user, credentials read from environment variables, password stored
hashed. JWT session strategy, so no database. Middleware protects the
dashboard route and redirects to `/login`.

This is deliberately the smallest thing that is still a real login rather than
a hardcoded `if (password === "admin")`.

### 2.7 State is in memory

The service holds status in memory. On restart it resets to `pending`, running.

This is a scope decision, not an oversight. For more than one service instance,
or for state that must survive a deploy, the state and the timer would move to
Redis with a single scheduler holding a lock. That is out of scope here.

### 2.8 Pause and resume are idempotent

Pausing an already-paused cycle returns the current state with `200`, not an
error. Same for resume. Two users clicking at the same moment should not
produce a failure.

### 2.9 The interval is configurable

`STATUS_INTERVAL_MS` defaults to `60000`. A reviewer can set it to `3000` and
watch three transitions in ten seconds instead of waiting three minutes.

---

## 3. API contract

Base: status service, internal only.

All state-returning endpoints share one payload shape:

```json
{
  "status": "pending" | "accepted" | "blocked",
  "isRunning": true,
  "nextChangeAt": "2026-08-17T12:34:56.000Z",
  "intervalMs": 60000,
  "serverTime": "2026-08-17T12:34:26.000Z"
}
```

`nextChangeAt` is `null` when paused; `remainingMs` is included instead.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/status` | Current state. Used for the initial render. |
| `POST` | `/pause` | Freeze the cycle. Idempotent. |
| `POST` | `/resume` | Continue the cycle. Idempotent. |
| `GET` | `/events` | SSE stream. Emits a `status` event on every change and on pause/resume. |
| `GET` | `/health` | Liveness. |

Next.js exposes the same paths under `/api/status/*`, session-guarded.

---

## 4. Repo layout

```
/apps
  /web             Next.js (App Router, TypeScript)
  /status-service  Node + Fastify (TypeScript)
/README.md         How to run locally
/SPEC.md           This file
/PROCESS.md        How the work was done, and where the AI was wrong
/ai-history/       Exported Claude Code transcripts, in order
```

npm workspaces at the root. `npm run dev` starts both apps.

---

## 5. Out of scope

Named explicitly so their absence is a decision rather than a gap:

- Multiple users, roles, or per-user status.
- A database or any persistence across restart.
- Deployment, CI, containers beyond a local compose file.
- Rate limiting, audit log, observability.
- Internationalisation, theming, responsive polish beyond usable.

---

## 6. Acceptance criteria

Checked by hand before submitting.

- [ ] Logging out and back in works; the dashboard is unreachable when logged out.
- [ ] Status advances `pending -> accepted -> blocked -> pending` on the configured interval.
- [ ] The displayed status updates without a manual refresh.
- [ ] Running vs paused is unambiguous at a glance.
- [ ] Pause stops the cycle; the status is unchanged after three intervals.
- [ ] Resume continues from the remaining time, not from a fresh interval.
- [ ] Two browser tabs show the same status and the same running/paused state.
- [ ] A refresh mid-cycle shows the correct status and a correct countdown.
- [ ] Killing and restarting the service leaves the frontend recovering, not stuck.
- [ ] `POST /pause` twice in a row does not error.
- [ ] Calling the status service endpoints without a session fails.
- [ ] `README.md` gets a clean machine running from zero.

---

## 7. Open questions

None blocking. If the interval had to survive a service restart, or if more
than one instance were expected, section 2.7 is the decision that would change
first.
