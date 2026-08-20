# Status Cycle App

A status cycles `pending → accepted → blocked → pending` on a small Fastify
service, one step every minute. A Next.js app displays it live over SSE, and a
logged-in user can pause and resume the cycle.

`SPEC.md` is the authority for every decision here — transport, auth, pause
semantics, the payload shape, and what is deliberately out of scope. It was
written before any code. If the code and the spec disagree, the spec wins.

## Requirements

**Node 24 or newer.** Not a preference: `npm test` runs `node --test`, which
type-strips TypeScript natively rather than compiling it first. That is stable
in Node 24, and the test suite depends on it.

`engine-strict=true` in `.npmrc` turns a wrong version into a clear failure at
`npm install`, instead of a confusing one much later at test time. `.nvmrc` is
committed, so `nvm use` picks the right version.

Nothing else is needed — no database, no Docker, no global installs.

## Run it

From the repo root:

```bash
npm install
npm run dev
```

That is the whole from-zero path. `dev` chains `setup`, which copies
`.env.example` to `.env` on first run, so a bare clone needs no manual step.
`setup` never overwrites an existing `.env`.

- Web app: <http://127.0.0.1:3000>
- Status service: <http://127.0.0.1:4000> — internal, the browser never calls it
  directly

## Sign in

```
Email:     reviewer@example.com
Password:  status-cycle
```

One seeded user, no database. The password is stored as a bcrypt hash in `.env`
(`AUTH_USER_PASSWORD_HASH`), never in plaintext; the hash committed in
`.env.example` is the hash of the password above, so a fresh clone signs in with
no extra step.

For your own password, generate a hash and paste it in raw — no quotes, no
escaping:

```bash
npx bcrypt "your-password" 10
```

## Watching the cycle

The interval defaults to 60 000 ms, so seeing the full cycle takes three
minutes. Set it lower in `.env`:

```
STATUS_INTERVAL_MS=3000
```

Three transitions in ten seconds. **Restart `npm run dev` after changing it** —
the service reads its configuration once at boot.

## Commands

Run these from the repo root.

| Command | What it does |
| --- | --- |
| `npm install` | installs all three workspaces |
| `npm run dev` | creates `.env` if missing, then starts both apps |
| `npm run build` | production build of the web app, plus a typecheck of the service |
| `npm start` | production: `next start` plus the service — run `build` first |
| `npm test` | the state machine unit tests, which are the whole automated scope (SPEC §5) |
| `npm run typecheck` | `tsc --noEmit` across all three workspaces |
| `npm run setup` | copies `.env.example` to `.env`; never overwrites |

Per workspace: append `-w apps/web`, `-w apps/status-service` or
`-w packages/contract` — but read the first item below before you do.

`build` and `start` need `.env` as well. If you skipped `dev` on a fresh clone,
run `npm run setup` first: a missing `.env` is silent at the `dotenv-cli` layer
and only surfaces later as `AUTH_USER_EMAIL is not set` during the build.

## Deploy

**SPEC §5 puts deployment out of scope, and it stayed there while the app was
built.** The `Dockerfile` and `railway.toml` were added afterwards, on request,
to put the dashboard on a public URL. They are an addition beyond the spec, not
part of it — nothing in `SPEC.md` was changed to accommodate them.

Both apps run in **one container, as one instance**, and that is forced by the
spec rather than chosen for convenience:

- The service holds the status and its timer **in memory** (§2.7), so a second
  replica is a second status and requests disagree depending on where they
  land. `numReplicas = 1` in `railway.toml` pins that. It also rules out
  anything serverless — the timer needs a process that stays alive.
- The service binds **`127.0.0.1`** (§2.5) and the browser never reaches it. Two
  containers would mean putting it on a public address and undoing that; one
  container keeps it internal, and only port 3000 is published.

Consequence worth knowing: a redeploy or a restart resets the cycle to
`pending`, running. That is §2.7 behaving as written, not a deployment fault.

### Environment

Eight variables, the same ones `.env.example` documents, set on the host instead
of in a file. There is no `.env` in the image — `.dockerignore` keeps it out —
and `dotenv-cli` is silent when the file is missing and never overrides a real
variable, so `npm start` needs no change.

**Generate fresh values for `SERVICE_TOKEN` and `AUTH_SECRET`.** The ones in
`.env.example` are committed, public, and for local use only:

```bash
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

`AUTH_USER_PASSWORD_HASH` contains `$` separators. If a host's variable UI eats
them, `auth.ts` refuses to boot with an explicit message rather than silently
rejecting every password — check the deploy logs first.

### Run the container locally

Worth doing before pushing, because it is the same image the host builds:

```bash
docker build -t status-cycle .
docker run --rm -p 3000:3000 --env-file .env -e STATUS_INTERVAL_MS=3000 status-cycle
```

`--env-file .env` reuses the local values and sidesteps every `$`-quoting
problem. Then <http://127.0.0.1:3000>, and everything under "What to try" below
applies unchanged — including `curl http://127.0.0.1:4000/health` from the host,
which must fail to connect. That is §2.5 holding: the service is in the
container, not on the network.

The image is ~1.6 GB, which is large for what it does. The usual
`npm prune --omit=dev` is not available: `tsx` is a devDependency but is what
*runs* the service in production, so pruning would leave the service unable to
start.

## Things that will bite you

### `npm run dev -w apps/web` bypasses the env injection

Only the **root** scripts wrap the command in `dotenv-cli`. The per-workspace
scripts are bare — `next dev`, `tsx watch src/server.ts` — and Next.js looks for
`.env` in `apps/web/`, not at the repo root, so running a workspace directly
gets no configuration at all:

- `apps/web` fails with `AUTH_USER_EMAIL is not set.`
- `apps/status-service` fails with `SERVICE_TOKEN is not set.`

Both are deliberate. The apps refuse to start rather than boot misconfigured and
misbehave later. Use the root `npm run dev`, or pass the environment yourself:

```bash
npx dotenv -e .env --no-expand -- npm run dev -w apps/status-service
```

`--no-expand` is not optional. Without it `dotenv-expand` reads the `$`
separators in the bcrypt hash as variable references and eats them — a hash
starting `$2b$10$xedVEx…` arrives at the app as `$2b$10.kU2…` — and every
password comparison then silently returns false. Nothing throws, nothing is
logged, the login form just never works. Quoting the value does not help; only
the flag does. (`auth.ts` shape-checks the hash at startup to turn that into one
clear sentence, but the flag is still the fix.)

### Ctrl-C on Windows asks "Terminate batch job (Y/N)?"

Press **Y**. That is normal `cmd.exe` behaviour for a batch-launched process,
not a hang — and it is asked once per process, so with both apps running under
`concurrently` expect the prompt more than once.

If a port is still held afterwards:

```
netstat -ano | findstr :3000
taskkill /PID <pid> /F
```

Worth checking before debugging anything else: a stale dev server looks exactly
like broken code.

### The service's `build` is a typecheck, not an emit

`npm run build -w apps/status-service` is `tsc --noEmit`. There is no `dist/`
and there never will be — `npm start` runs the TypeScript source through `tsx`,
the same as `dev` does. Emitting would drag `packages/contract`'s source outside
`rootDir` and buy nothing. If you are looking for build output from the service,
you are looking for something that does not exist.

The root `npm run build` does produce real output for the web app: an ordinary
`.next/` production build.

### Always `127.0.0.1`, never `localhost`

The status service binds `127.0.0.1` explicitly — IPv4 only, because it is
internal and the browser has no business reaching it. Node 18 and later resolve
DNS in verbatim order, so on Windows `localhost` usually hands back `::1` first
and you get

```
ECONNREFUSED ::1:4000
```

from a service that is running perfectly. That is why `STATUS_SERVICE_URL` in
`.env.example` is written as an IP address rather than a hostname, and why the
`curl` commands below use one. Use <http://127.0.0.1:3000> in the browser too,
for consistency.

## What to try

Against the service and the proxy — the two independent auth checks
(SPEC §2.5), with `SERVICE_TOKEN` taken from your `.env`:

```bash
# 200 — /health is the one endpoint exempt from the shared secret
curl http://127.0.0.1:4000/health

# 401 — the service, with no x-service-token header
curl -i -X POST http://127.0.0.1:4000/pause

# 200 — the same call with the header
curl -i -X POST http://127.0.0.1:4000/pause -H "x-service-token: dev-service-token-change-me"

# 401 — the Next.js proxy route, with no session cookie
curl -i -X POST http://127.0.0.1:3000/api/status/pause
```

In the browser, with `STATUS_INTERVAL_MS=3000`:

- Open two tabs. They agree on the status and on running/paused, and the
  countdowns stay within a second of each other.
- Refresh mid-cycle, then pause and refresh again. The status and the remaining
  time survive both, and resume continues from the remainder rather than
  restarting the interval.
- Pause, wait three intervals, and confirm the status has not moved.
- Kill the service. The badge flips to `Reconnecting`, the last status stays on
  screen but dimmed, and the countdown disappears because it can no longer be
  trusted. Start the service again and the tab recovers on its own, with no
  refresh.
- Sign out, then open <http://127.0.0.1:3000/dashboard> directly. You get the
  login page.

## Layout

```
apps/web/                 Next.js App Router — pages, proxy routes, auth
apps/status-service/      Fastify — owns the status, the timer and the SSE stream
packages/contract/        the shared payload type, source-only, no build step
scripts/setup-env.mjs     creates .env from .env.example
Dockerfile, railway.toml  both apps in one container — added after the fact, see Deploy
SPEC.md                   the decisions, written before the code
PROCESS.md                how the work was done
ai-history/               the AI session transcripts, in order
```

All configuration lives in one root `.env`, injected by `dotenv-cli`.
`STATUS_INTERVAL_MS` and `SERVICE_TOKEN` have to agree across both apps, so
there is deliberately no per-app env file. `.env.example` is committed and is
the reference; `.env` is gitignored.

## Reading further

- **`SPEC.md`** — the authority. Every decision, with its reasoning, and what is
  out of scope.
- **`PROCESS.md`** — how the work was done, and where the AI was wrong.
- **`ai-history/`** — the AI session transcripts, in order and **unedited**.
  That includes the sessions that went wrong: the wrong turns, the corrections
  and the dead ends are all still there. Showing the process rather than a
  tidied-up version of it was an explicit requirement of this test.
- **`CLAUDE.md`** — the working agreement those sessions ran under.
