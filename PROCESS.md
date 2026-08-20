# PROCESS

How this was built, and where the AI was wrong.

The transcripts in `ai-history/` are the full record, unedited, including the
sessions that went badly. This file is the short version.

---

## Before any AI was involved

I wrote `SPEC.md` by hand first, and committed it before opening the coding
agent. The brief left several things open, and I wanted those decided by me
rather than by whatever the model happened to generate:

- Where the timer lives, and why a client-side timer breaks with two tabs open.
- What pause actually means: whether resuming gives back the remaining time or
  a fresh interval.
- Which transport carries updates.
- What is deliberately out of scope.

The git history shows `SPEC.md` landing before any source file. That ordering
was intentional.

## How the sessions were run

Seven sessions, one concern each, each exported to `ai-history/` in order. Every
session started in plan mode with no code written until I had read the plan and
responded to it. I declined auto-approve mode for anything touching logic, so
every diff in the repo was reviewed before it was accepted.

`CLAUDE.md` was written in session 02 as a working agreement: no new
dependencies without asking, keep the service core pure, one concern per commit,
never edit `SPEC.md`.

## Where the AI was wrong, or corrected me

**My justification for SSE was wrong.** My original spec rejected polling as
"laggy or wasteful". The planning session pointed out this is false: since
`nextChangeAt` is published, a polling client could schedule a fetch at exactly
the transition. The real reason to push is that pause and resume are
unscheduled and originate in another tab, so no client can anticipate them. I
rewrote §2.2 and recorded the change in §8.

**`node --test src` does not work on Node 24.** The agent planned that command,
ran it, found that Node treats a directory argument as a file to execute, and
pinned the working form instead. It found this itself rather than shipping a
broken script.

**`dotenv-cli` was silently destroying the bcrypt hash.** Variable expansion is
on by default and eats the `$` separators in a bcrypt hash, so a correct
password would simply never match, with no error anywhere. What makes this
dangerous is that it only corrupts hashes whose salt starts with a certain
character — 8 of 40 test hashes survived — so it would have worked on some
machines and failed on others. Fixed with `--no-expand`, plus a startup check
that validates the hash shape and names the likely cause in the error message.

**An interrupted run left the repo inconsistent.** A session was interrupted
after it had already committed two files. The rollback removed the files from
disk but could not undo the commit, so `HEAD` held files the working tree did
not have. The lesson, now followed: no commits mid-run.

## Decisions I made against the obvious choice

**The proxy returns 200 with an empty stream when the service is down, not 502.** Per the HTML spec, `EventSource` treats any non-200 response as a
permanent failure: it closes and never retries. A 502 would leave a tab stuck
on "reconnecting" forever, breaking the recovery criterion in §6. A clean
end-of-stream is the case browsers do retry.

**TypeScript pinned to 5.9.3, not the 7.x native port.** Next 16 predates 7.x. A
toolchain incompatibility surfacing on a reviewer's machine is
indistinguishable from a bug in my code, and the speed gain is irrelevant at
this size.

**The first plan was never executed.** I ran it in plan mode, declined to
proceed, folded its conclusions into `SPEC.md` as Revision 2 by hand, and
implemented from the amended spec instead. The plan's job was to attack the
spec, not to become a task list.

**Positive matcher, not a negative lookahead.** The page guard matches
`/dashboard/:path*` explicitly rather than excluding `/api`. A new route is
then unguarded by default rather than guarded by accident — which matters here,
because a redirect on an SSE request makes `EventSource` fetch HTML, fail to
parse, and reconnect in a loop.

## Verification

Every acceptance criterion in §6 was checked by hand, not just typechecked. The
ones worth naming:

- Twenty consecutive transitions with `nextChangeAt` ending in the same
  millisecond every time — zero drift, which is what §2.4 exists for.
- Paused with 1333ms remaining; resume fired the transition 1333ms later, not a
  fresh interval.
- Killed the service mid-stream and confirmed the tab recovered on restart with
  no manual refresh.
- Backgrounded a tab for a minute and confirmed the countdown was correct
  immediately on return, which is what proves it is timestamp-derived rather
  than decremented locally.
- Ran the whole thing from a clean clone, using only `README.md`.

## Deploying, which §5 says is out of scope

It still is. Nothing was built with deployment in mind, and `SPEC.md` was not
edited to pretend otherwise — the `Dockerfile` and `railway.toml` were added
after the app was finished, because a public URL is easier to review than a
clone.

What made that a small change rather than a rewrite is that the spec had already
decided the two things a deployment has to respect. §2.7 puts the status and its
timer in memory, so the deployment is pinned to a single replica. §2.5 binds the
service to `127.0.0.1`, so both processes share one container and only the web
port is published. Deploying did not require relaxing either; it required
writing them down somewhere a host can read.

The one thing it did surface: `tsx` is listed as a devDependency but is what
runs the service in production, so the image cannot prune dev dependencies and
is larger than it should be. That is a consequence of "nothing is compiled to
`dist/`" that only becomes visible once you package the thing.

The container was right on the first try; the deployment was not. Railway
inspected the repo, found the npm workspaces, and offered a service per
workspace — so the first deploy ran only `apps/status-service`, built by
Railway's own builder, having never seen the `Dockerfile`. It then failed in the
most unhelpful way available: the service started correctly, bound `127.0.0.1`
as designed, and became permanently unreachable to a health check arriving from
outside the container. No error, no log line, an hour and a half of retries, and
the only clue was the service being named after a workspace package instead of
the repo.

Two things are worth taking from that. Verifying the image locally was what made
the diagnosis quick — the container was already known-good, so the fault had to
be in what the platform was doing with it. And a decision that is correct for
the app can be exactly what makes a deployment fail silently; §2.5's
`127.0.0.1` bind is a good decision that produced a terrible failure mode one
layer out. Both are written up in `README.md` under "Things that will bite you",
which is where I would look for them.

## What I would do differently with more time

State is in memory, so a restart resets it. For more than one service instance
the state and the scheduler would move to Redis with a single scheduler holding
a lock. That is named as out of scope in §5 rather than left as a gap.

There are no route tests and no end-to-end tests. Testing is scoped in §5 to
unit tests on the state machine, which carries the logic the pause and resume
semantics depend on. With more time the proxy's abort propagation and the SSE
reconnect path are the two places I would add coverage first, since both are
easy to break silently.
