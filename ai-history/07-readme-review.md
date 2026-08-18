 ▐▛███▜▌   Claude Code v2.1.234
▝▜█████▛▘  Opus 5 · Claude Max
  ▘▘ ▝▝    E:\current\nathaniel\status-cycle-app


> /rename 07-readme-review 
  ⎿  Session renamed to: 07-readme-review

> Read SPEC.md and CLAUDE.md.                                                   
                                                                                
  Two tasks.                                                                    
                                                                                
  Task 1 — write README.md at the repo root. A reviewer clones this and         
  must get it running with no questions. Include:                               
  - Node 24 requirement and why (node:test type stripping).                     
  - npm install && npm run dev as the whole from-zero path.                     
  - The seeded login credentials.                                               
  - STATUS_INTERVAL_MS, and that setting it to 3000 makes transitions           
  observable in seconds.                                                        
  - That npm run dev -w <workspace> bypasses dotenv-cli, so env must be         
  passed manually. This bit me during verification.                             
  - On Windows, Ctrl-C asks "Terminate batch job (Y/N)?" once per               
  process. Normal cmd.exe behaviour, press Y.                                   
  - That npm run build for the service is a typecheck, not an emit, so          
  there is no dist/.                                                            
  - Always 127.0.0.1, never localhost, and why.                                 
                                                                                
  Task 2 — review the whole repo against SPEC.md §2 and §6. For each            
  acceptance criterion, say whether it holds and point at the code that         
  makes it hold. Report only. Do not fix anything in this session.              
                                                                                
  Do not write PROCESS.md. I'm writing that myself.                             

● I'll start by reading the authority documents and surveying the repo.

  Read 1 file, listed 1 directory, ran 25 shell commands (ctrl+o to expand)

● I have everything I need. Writing the plan file now.

● Updated plan
  ⎿  /plan to preview

● I read SPEC.md and CLAUDE.md, then the whole tree — both apps, the contract
  package, config, tests. I ran the test suite and verified the seeded
  credentials against the committed hash. The README plan is in the plan file;
  here is Task 2 in full.

  ---

  Review against SPEC.md §2 and §6

  §2 — Decisions

  §: 2.1 service is the only source of truth
  Verdict: Holds
  What makes it hold: No status arithmetic anywhere in apps/web. The only client

  timer is status-dashboard.tsx:78 (1s), and it feeds formatRemaining alone —
  status comes solely from applySnapshot in use-status-stream.ts:110.
  ────────────────────────────────────────
  §: 2.2 SSE for updates, REST for commands
  Verdict: Holds
  What makes it hold: EventSource('/api/status/events') at
  use-status-stream.ts:141; commands are fetch(…,  {method:'POST'}) at :209.
  All three named costs are handled: request.signal forwarded
  (api/status/events/route.ts:76, lib/status-service.ts:104); upstream death
  closes the client stream — both exits of pull call controller.close()
  (events/route.ts:118,131); and the guard never touches /api/status/* (below).
  ────────────────────────────────────────
  §: 2.3 remaining time carries over
  Verdict: Holds
  What makes it hold: pause() status-machine.ts:118 with the Math.max(0, …)
  clamp; resume() :137 restores now + remainingMs then hands to tick, so a
  spent remainder transitions immediately rather than arming a zero-length
  timer. Both tested.
  ────────────────────────────────────────
  §: 2.4 timestamps, not setInterval
  Verdict: Holds
  What makes it hold: arm() status-store.ts:97 derives setTimeout from absolute
  nextChangeAt and re-arms after every change; tick keeps the next deadline on
  the original grid (status-machine.ts:88). The one setInterval is the : ping
  heartbeat (sse.ts:118), which has no deadline to drift from.
  ────────────────────────────────────────
  §: 2.5 browser never talks to the service
  Verdict: Holds, both halves
  What makes it hold: Service binds 127.0.0.1 (server.ts:66). SERVICE_TOKEN
  lives
  only in lib/status-service.ts:59, imported exclusively by route handlers and
  the server component. Check 1 = auth() in proxySnapshot :127 and
  events/route.ts:69; check 2 = the onRequest hook routes.ts:41. /health is
  exempt structurally — registered outside the guarded plugin (routes.ts:36).
  30-minute cap at sse.ts:44; sign-out closes the stream at
  status-dashboard.tsx:119.
  ────────────────────────────────────────
  §: 2.6 Auth.js v5 credentials
  Verdict: Holds, with a documented rename
  What makes it hold: next-auth@5.0.0-beta.32, JWT strategy, bcrypt hash, one
  seeded user, one auth.ts. The spec says "middleware"; Next 16 renamed the
  convention and the repo has proxy.ts. That is the same feature, and the
  rename is why the single-file auth.ts works — proxy runs on Node, so there is
   no Edge bundle forcing the usual auth.config.ts split. Reasoning is in both
  file headers.
  ────────────────────────────────────────
  §: 2.7 in-memory state
  Verdict: Holds
  What makes it hold: createSnapshot status-machine.ts:52 — pending, running,
  now
   + intervalMs; constructed once in server.ts:32.
  ────────────────────────────────────────
  §: 2.8 idempotent pause/resume
  Verdict: Holds, structurally
  What makes it hold: The machine returns the input object on a no-op, and
  commit
  status-store.ts:145 checks by reference — so a second pause costs no timer
  work and no broadcast but still answers 200. The §2.8 no-await rule is
  enforced by shape: the three snapshot handlers in routes.ts are not async
  (:57, :66, :74), so they cannot acquire an await point by accident.
  ────────────────────────────────────────
  §: 2.9 configurable interval
  Verdict: Holds
  What makes it hold: readPositiveNumber(env, 'STATUS_INTERVAL_MS', 60_000)
  config.ts:57, and a set-but-invalid value throws rather than falling back.
  ────────────────────────────────────────
  §: 2.10 the UI never guesses
  Verdict: Holds
  What makes it hold: sendCommand sets no local status — only pendingCommand
  (use-status-stream.ts:205). Countdown recomputed from nextChangeAt each tick,
   never decremented (status-dashboard.tsx:93). Offset seeded to 0 and written
  only in applySnapshot, never from initialSnapshot (use-status-stream.ts:82),
  with a Number.isFinite guard against a NaN poisoning every later countdown.
  ────────────────────────────────────────
  §: 2.11 explicit connection state
  Verdict: Holds
  What makes it hold: The three states are named exactly as the spec does
  (use-status-stream.ts:31); de-emphasis is opacity-40 on the status card
  (status-dashboard.tsx:135) and showCountdown requires live (:103).

  One nit, not a violation: on a first page load with the service already down,
  the badge shows Reconnecting rather than Connecting — onerror sets it before
  any connection was ever established (use-status-stream.ts:172). Defensible
  reading of §2.11 either way.

  §6 — Acceptance criteria

  Provable from code and the test run (8):

  Criterion: Dashboard unreachable when logged out
  Verdict: Holds
  Evidence: proxy.ts:44 matcher ['/dashboard/:path*']. I compiled it through
  Next's bundled path-to-regexp and asserted both directions: matches
  /dashboard, /dashboard/, /dashboard/x; does not match /dashboardx, /login, or
   /api/status/*. dashboard/page.tsx:29 re-checks the session independently, so
   a matcher edit cannot silently unguard the page.
  ────────────────────────────────────────
  Criterion: POST /api/status/pause with no cookie → 401
  Verdict: Holds
  Evidence: proxySnapshot lib/status-service.ts:127 → unauthorized() :113. 401,
  deliberately not a redirect — a 302 would put EventSource in a hot loop.
  ────────────────────────────────────────
  Criterion: POST /pause with no x-service-token → 401
  Verdict: Holds
  Evidence: routes.ts:41. The typeof token !== 'string' arm covers Node
  collapsing a repeated header into an array, and loadConfig guarantees a
  non-empty secret so an absent header can never compare equal (config.ts:44).
  ────────────────────────────────────────
  Criterion: POST /pause twice does not error
  Verdict: Holds
  Evidence: commit's reference check, above. Second call: no broadcast, still
  200
  with a freshly stamped snapshot.
  ────────────────────────────────────────
  Criterion: Unit tests pass — all six named cases
  Verdict: Holds
  Evidence: Ran it: 15 tests, 6 suites, 0 fail on Node v24.13.1. Cycle order
  :47,
  tick-while-paused :92, pause captures remainder :83, resume restores it :104,
   double pause :99, timer boundary :137–:167. Plus catch-up and serverTime
  ownership beyond what §6 names.
  ────────────────────────────────────────
  Criterion: Pause stops the cycle
  Verdict: Holds
  Evidence: tick returns its input while paused (status-machine.ts:83) and arm()

  leaves no timer when isRunning is false (status-store.ts:103) — two
  independent reasons nothing fires.
  ────────────────────────────────────────
  Criterion: Resume continues from the remainder
  Verdict: Holds
  Evidence: Tested explicitly at status-machine.test.ts:104: due at +40 000, not

  before, not at +60 000.
  ────────────────────────────────────────
  Criterion: Running vs paused unambiguous
  Verdict: Holds
  Evidence: Word plus dot plus button label, all derived from snapshot.isRunning

  (status-dashboard.tsx:158, :212). Not colour alone.

  Designed for, needs the hands-on pass §6 asks for (6):

  Criterion: Advances on the configured interval
  Verdict: Expect holds
  The mechanism that should make it true: fire() → tick → broadcast → arm()
  (status-store.ts:120). Verify with STATUS_INTERVAL_MS=3000.
  ────────────────────────────────────────
  Criterion: Updates without a manual refresh
  Verdict: Expect holds
  The mechanism that should make it true: Broadcast to every subscriber; each
  tab
  holds its own 1:1 upstream (sse.ts:120).
  ────────────────────────────────────────
  Criterion: Two tabs agree, countdowns within 1s
  Verdict: Expect holds
  The mechanism that should make it true: Status and running/paused come from
  one
  broadcast, so they are identical. The countdowns are two independent 1s
  intervals started at different moments, and formatRemaining uses Math.ceil —
  so the worst case is just under 1s apart. This is the tightest criterion in
  §6; worth actually watching.
  ────────────────────────────────────────
  Criterion: Refresh mid-cycle
  Verdict: Expect holds
  The mechanism that should make it true: Server first paint (readSnapshot,
  page.tsx:35) then snapshot-on-connect (sse.ts:112).
  ────────────────────────────────────────
  Criterion: Refresh while paused preserves the remainder
  Verdict: Expect holds
  The mechanism that should make it true: remainingMs is on the wire in every
  snapshot; the paused branch reads it directly rather than counting
  (status-dashboard.tsx:99).
  ────────────────────────────────────────
  Criterion: Kill the service → reconnecting, recovers with no refresh
  Verdict: Expect holds — the subtlest one
  The mechanism that should make it true: endedStream() (events/route.ts:62) is
  the load-bearing part: a 502 would make EventSource go CLOSED permanently, so
   the route answers a valid stream that  ends, which is the case the browser
  retries. The hook only counts attempts when readyState === CLOSED (:181), so
  a dead service retries indefinitely while a 401 terminates after three tries.
   Both directions of that are worth confirming by hand.

  Do not hold (2), both deliverables rather than code:

  - README.md gets a clean machine running from zero — no README exists. Task 1.
  - PROCESS.md and ai-history/ present, complete, no secrets — ai-history/ is
  present with six transcripts (01–06; this session will be 07). PROCESS.md does
  not exist yet — yours to write. On secrets: I scanned every tracked file. No
  API keys, no private keys, no real credentials. The only bcrypt hash anywhere
  is the committed dev one for status-cycle, AUTH_SECRET is the dev-…-change-me
  placeholder, and 05-auth.md redacts it as <committed dev value>. One thing for
  you to decide: 01-planning.md:9 and 02-scaffold.md:9 carry your personal
  email address in the Claude Code startup banner. Not a secret, but it is in a
  graded deliverable.

  Nothing was changed in this session.
  ⎿  User rejected Claude's plan:
     ╭─────────────────────────────────────────────────────────────────────────╮
     │ Session 07 — README + spec review                                       │
     │                                                                         │
     │ Context                                                                 │
     │                                                                         │
     │ Two deliverables, tracked by SPEC.md §6 as acceptance criteria in their │
     │ own right:                                                              │
     │                                                                         │
     │ - README.md is missing. §6 requires "README.md gets a clean machine     │
     │ running                                                                 │
     │ from zero". The repo currently has none, so a reviewer who clones it    │
     │ has to read                                                             │
     │ package.json and .env.example to find the login credentials and the run │
     │ path.                                                                   │
     │ - The repo has never been read end-to-end against §2 and §6. Six        │
     │ implementation                                                          │
     │ sessions each verified their own slice; nothing has checked the whole   │
     │ against the                                                             │
     │ spec in one pass.                                                       │
     │                                                                         │
     │ Task 2 is report only — no fixes this session. PROCESS.md is the user's │
     │ to write.                                                               │
     │ SPEC.md is never edited.                                                │
     │                                                                         │
     │ Everything below was verified against the source in this session, not   │
     │ recalled.                                                               │
     │                                                                         │
     │ ---                                                                     │
     │                                                                         │
     │ Task 1 — write README.md at the repo root                               │
     │                                                                         │
     │ One new file. Nothing else is touched.                                  │
     │                                                                         │
     │ Facts verified before writing                                           │
     │                                                                         │
     │ Claim: Node 24 required                                                 │
     │ How it was checked: .nvmrc = 24, engines.node = >=24, .npmrc has        │
     │ engine-strict=true; local Node is v24.13.1                              │
     │ ────────────────────────────────────────                                │
     │ Claim: npm test passes                                                  │
     │ How it was checked: ran it — 15 tests, 6 suites, 0 fail; node --test    │
     │ discovers                                                               │
     │ src/status-machine.test.ts and type-strips it                           │
     │ ────────────────────────────────────────                                │
     │ Claim: Credentials are reviewer@example.com / status-cycle              │
     │ How it was checked: bcrypt.compare('status-cycle', <hash from           │
     │ .env.example>) →                                                        │
     │ true; a wrong password → false                                          │
     │ ────────────────────────────────────────                                │
     │ Claim: npm run dev needs no manual step                                 │
     │ How it was checked: root dev = npm run setup && dotenv -e .env          │
     │ --no-expand --                                                          │
     │ concurrently …; scripts/setup-env.mjs copies .env.example → .env and    │
     │ never                                                                   │
     │ overwrites                                                              │
     │ ────────────────────────────────────────                                │
     │ Claim: -w bypasses env injection                                        │
     │ How it was checked: only the root scripts wrap in dotenv-cli;           │
     │ apps/web's dev is                                                       │
     │ bare next dev, and Next loads .env from apps/web/, not the repo root —  │
     │ so                                                                      │
     │ nothing is loaded at all                                                │
     │ ────────────────────────────────────────                                │
     │ Claim: Service build emits nothing                                      │
     │ How it was checked: apps/status-service build = tsc --noEmit; start =   │
     │ tsx                                                                     │
     │ src/server.ts; noEmit: true in tsconfig.base.json                       │
     │ ────────────────────────────────────────                                │
     │ Claim: 127.0.0.1 is load-bearing                                        │
     │ How it was checked: server.ts binds host: '127.0.0.1' explicitly (v4    │
     │ only);                                                                  │
     │ Node ≥18 uses verbatim DNS order, so localhost can resolve ::1 first on │
     │                                                                         │
     │ Windows                                                                 │
     │ ────────────────────────────────────────                                │
     │ Claim: .env missing breaks build/start                                  │
     │ How it was checked: dotenv-cli calls dotenv.config() and does not check │
     │ the                                                                     │
     │ result, so a missing .env is silent; the failure surfaces later as      │
     │ auth.ts's                                                               │
     │ AUTH_USER_EMAIL is not set during next  build                           │
     │                                                                         │
     │ Sections, in order                                                      │
     │                                                                         │
     │ 1. What this is — two or three sentences. A status cycles pending →     │
     │ accepted → blocked on a Fastify service; a Next.js app shows it live    │
     │ over SSE and can pause and                                              │
     │ resume it. Point at SPEC.md as the authority for every decision.        │
     │ 2. Requirements — Node 24 or newer, and why: npm test runs node --test, │
     │ which                                                                   │
     │ type-strips TypeScript natively instead of compiling it.                │
     │ engine-strict=true turns a                                              │
     │ wrong version into a clear failure at npm install rather than a         │
     │ confusing one at test                                                   │
     │ time. .nvmrc is committed.                                              │
     │ 3. Run it — the whole from-zero path is two commands:                   │
     │ npm install                                                             │
     │ npm run dev                                                             │
     │ 3. dev chains setup, which creates .env from .env.example on first run  │
     │ and never                                                               │
     │ overwrites. Web on http://127.0.0.1:3000, service on                    │
     │ http://127.0.0.1:4000.                                                  │
     │ 4. Sign in — reviewer@example.com / status-cycle, seeded from           │
     │ .env.example, hash                                                      │
     │ stored not the password. Note that changing it means npx bcrypt "…" 10  │
     │ and pasting the                                                         │
     │ hash raw.                                                               │
     │ 5. Watching it cycle — STATUS_INTERVAL_MS defaults to 60000; set it to  │
     │ 3000 in                                                                 │
     │ .env to see three transitions in ten seconds. Restart npm run dev — the │
     │ service                                                                 │
     │ reads config once at boot (apps/status-service/src/config.ts).          │
     │ 6. Commands — small table: dev, build, start, test, typecheck, setup,   │
     │ and                                                                     │
     │ the -w <workspace> form. State plainly that build and start need a      │
     │ .env, so run                                                            │
     │ npm run setup first on a bare clone if you skip dev.                    │
     │ 7. Things that will bite you — the section the user asked for, one      │
     │ short heading each:                                                     │
     │   - npm run dev -w apps/web bypasses dotenv-cli. Only the root scripts  │
     │ inject the                                                              │
     │ env. Run bare and the app dies at startup with AUTH_USER_EMAIL is not   │
     │ set; the                                                                │
     │ service dies with SERVICE_TOKEN is not set. Fix: use the root npm run   │
     │ dev, or wrap                                                            │
     │ it yourself — npx dotenv -e .env --no-expand -- npm run dev -w          │
     │ apps/status-service.                                                    │
     │ --no-expand is not optional: without it dotenv-expand eats the $        │
     │ separators in                                                           │
     │ the bcrypt hash and login silently never works.                         │
     │   - Windows Ctrl-C asks "Terminate batch job (Y/N)?" — once per         │
     │ process, so expect it                                                   │
     │ more than once with concurrently. Press Y. Normal cmd.exe behaviour,    │
     │ not a                                                                   │
     │ hang. If a stray keeps holding a port: netstat -ano | findstr :3000,    │
     │ then                                                                    │
     │ taskkill /PID <pid> /F.                                                 │
     │   - The service's build is a typecheck, not an emit. tsc --noEmit, so   │
     │ there is no                                                             │
     │ dist/ and there never will be — npm start runs the TypeScript through   │
     │ tsx.                                                                    │
     │ Emitting would drag packages/contract's source outside rootDir for no   │
     │ gain.                                                                   │
     │   - Always 127.0.0.1, never localhost. The service binds 127.0.0.1      │
     │ (IPv4 only)                                                             │
     │ and Node ≥18 resolves in verbatim DNS order, so on Windows localhost    │
     │ hands back                                                              │
     │ ::1 first and you get ECONNREFUSED ::1:4000 from a service that is      │
     │ running fine.                                                           │
     │ This is why STATUS_SERVICE_URL is written out as an IP, and why any     │
     │ curl check                                                              │
     │ should use one too.                                                     │
     │ 8. What a reviewer should try — short checklist mirroring the           │
     │ observable half of §6:                                                  │
     │ two tabs agree, refresh mid-cycle, refresh while paused, kill the       │
     │ service and watch it                                                    │
     │ say Reconnecting then recover on restart, curl the service with and     │
     │ without                                                                 │
     │ x-service-token, curl /api/status/pause with no cookie.                 │
     │ 9. Layout and further reading — the tree from SPEC.md §4 in brief, then │
     │ pointers:                                                               │
     │ SPEC.md (authority), PROCESS.md, ai-history/, CLAUDE.md.                │
     │                                                                         │
     │ Style                                                                   │
     │                                                                         │
     │ Match the existing prose in CLAUDE.md and .env.example: plain           │
     │ sentences, reasons given                                                │
     │ once, no marketing. No badges, no emoji. Every command copy-pasteable   │
     │ as written.                                                             │
     │                                                                         │
     │ ---                                                                     │
     │                                                                         │
     │ Task 2 — review against SPEC.md §2 and §6 (report only, complete)       │
     │                                                                         │
     │ Full findings are in the chat response for this session. Headline:      │
     │                                                                         │
     │ - §2.1–§2.11: all eleven decisions hold in code. One documented         │
     │ deviation — §2.6 says                                                   │
     │ "middleware", the repo has apps/web/proxy.ts, which is Next 16's rename │
     │ of the same                                                             │
     │ feature; the spec's intent (single auth.ts, positive-list matcher,      │
     │ redirect to                                                             │
     │ /login) is preserved and the reasoning is in the file header.           │
     │ - §6: 14 of 16 criteria hold, of which 8 are provable from code plus    │
     │ the test run and                                                        │
     │ 6 need the hands-on pass §6 asks for. The two that do not hold are the  │
     │ two deliverables                                                        │
     │ that do not exist yet: README.md (this session's Task 1) and PROCESS.md │
     │ (the user's).                                                           │
     │ - One thing worth a decision, not a defect: ai-history/01-planning.md   │
     │ and                                                                     │
     │ 02-scaffold.md carry the user's personal email address in the Claude    │
     │ Code startup                                                            │
     │ banner. Not a secret — no key, token or password leaked anywhere in the │
     │ tracked tree —                                                          │
     │ but §6 asks about the contents of ai-history/ and it is the reviewer's  │
     │ call.                                                                   │
     │                                                                         │
     │ ---                                                                     │
     │                                                                         │
     │ Verification                                                            │
     │                                                                         │
     │ After writing README.md:                                                │
     │                                                                         │
     │ 1. Read it start to finish as if the repo had never been seen.          │
     │ 2. Confirm every command in it exists: cross-check the script names     │
     │ against the root and                                                    │
     │ workspace package.json files.                                           │
     │ 3. npm test still passes (unchanged — the README touches no code).      │
     │ 4. Optionally: npm run typecheck to confirm nothing was disturbed.      │
     ╰─────────────────────────────────────────────────────────────────────────╯

● Approved — writing the README now, with the transcripts note.

  Ran 1 shell command (ctrl+o to expand)

● Write(README.md)
  ⎿  Wrote 222 lines to README.md
      1 # Status Cycle App
      3 A status cycles `pending → accepted → blocked → pending` on a sma
        ll Fastify
      4 service, one step every minute. A Next.js app displays it live ov
      5 logged-in user can pause and resume the cycle.
      6 
        uth, pause
      8 semantics, the payload shape, and what is deliberately out of sco
        pe. It was
        pec wins.
     … +281 lines (ctrl+o to expand)

  Ran 2 shell commands, wrote 1 memory (ctrl+o to expand)

● README.md is written — E:\current\nathaniel\status-cycle-app\README.md, the
  only file added. Everything you asked for is in it:

  - Node 24 and why — node --test type-strips TypeScript natively;
  engine-strict=true makes a wrong version fail at install rather than at test
  time.
  - npm install && npm run dev as the whole from-zero path, with the note that
  dev chains setup so a bare clone needs no manual step.
  - Credentials — reviewer@example.com / status-cycle. I verified the committed
  hash actually matches that password before documenting it.
  - STATUS_INTERVAL_MS, with 3000 for three transitions in ten seconds, plus the
  restart requirement (config is read once at boot).
  - -w bypasses dotenv-cli — its own section, with the exact startup errors
  you'd see from each app and the npx dotenv -e .env --no-expand -- … escape
  hatch, including why --no-expand is not optional.
  - Ctrl-C "Terminate batch job (Y/N)?" — press Y, once per process so expect it
  twice, plus the netstat/taskkill recovery for a held port.
  - Service build is a typecheck — no dist/, and there never will be.
  - 127.0.0.1, never localhost — verbatim DNS ordering hands back ::1 on Windows
  and the service binds v4 only.

  Two things I added beyond the list, both from the review: npm run build and
  npm start also need .env, and a missing one is silent at the dotenv-cli layer
  — it surfaces much later as AUTH_USER_EMAIL is not set. And a "What to try"
  checklist mirroring the observable half of §6, with the four curl calls for
  the two independent auth checks.

  The transcripts note is in "Reading further": unedited, including the sessions
  that went wrong, with the reason stated. I've also saved the no-redaction
  decision and your reasoning to memory so a future session doesn't try to tidy
  ai-history/.

  The review report stands as delivered above — nothing in the codebase was
  changed. The two §6 criteria that didn't hold were the missing README, now
  written, and PROCESS.md, which is yours.

✻ Worked for 8m 56s
※ recap: Wrote README.md at the repo root covering setup, credentials, and the Windows/env gotchas, and delivered the SPEC §2/§6 review as a report with no code changes. Next: you write PROCESS.md, the last unmet acceptance criterion. (disable recaps in /config)