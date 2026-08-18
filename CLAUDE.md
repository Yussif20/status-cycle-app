# CLAUDE.md

A status cycles `pending → accepted → blocked` on a server, every minute. A
Next.js app displays it live and lets a logged-in user pause and resume it.

**`SPEC.md` is the authority.** Every decision — transport, auth, pause
semantics, the payload shape, what is out of scope — is settled there with its
reasoning. Read it before proposing anything; if the code and the spec disagree,
the spec wins. **Never edit `SPEC.md`.**

## Stack

| Workspace | What it is | Key versions |
| --- | --- | --- |
| `apps/web` | Next.js App Router, TypeScript, Tailwind v4 | next 16.3.1, react 19.2.8, tailwindcss 4.3.3 |
| `apps/status-service` | Fastify, TypeScript, run through `tsx` | fastify 5.12.0, tsx 4.23.12 |
| `packages/contract` | Shared payload types, source-only | — |
| root | npm workspaces, shared toolchain | typescript 5.9.3, concurrently 10.0.5, dotenv-cli 11.0.0 |

**Node 24 or newer is required**, because `npm test` type-strips TypeScript
natively rather than compiling it. `engine-strict=true` in `.npmrc` makes a wrong
version fail at install with a clear message instead of failing later at test
time. Versions are pinned exactly, and `package-lock.json` is committed.

## Commands

Run everything from the repo root.

```bash
npm install          # install all workspaces
npm run dev          # creates .env if missing, then starts both apps
```

That is the whole from-zero path — `dev` chains `setup`, so a bare clone needs no
manual step. Web on `http://localhost:3000`, service on `http://127.0.0.1:4000`.

```bash
npm run build        # next build, plus a typecheck of the service
npm test             # unit tests (status service only, per SPEC §5)
npm run typecheck    # tsc --noEmit across all three workspaces
npm run setup        # copy .env.example to .env; never overwrites
npm start            # production: next start plus the service
```

Per workspace: `npm run <script> -w apps/web`, `-w apps/status-service`,
`-w packages/contract`.

**All configuration comes from one root `.env`**, injected by `dotenv-cli`.
`STATUS_INTERVAL_MS` and `SERVICE_TOKEN` have to agree across both apps, so there
is deliberately no per-app env file. `.env.example` is committed and is the
reference; `.env` is gitignored. Set `STATUS_INTERVAL_MS=3000` to watch
transitions without waiting a minute each time.

## Layout

```
apps/web/                 Next.js App Router
apps/status-service/      Fastify, owns the status and the timer
packages/contract/        shared payload types, no build step
scripts/setup-env.mjs     creates .env from .env.example
SPEC.md                   the authority — never edit
PROCESS.md, ai-history/   graded deliverables; ai-history/ is tracked
```

## Working rules

- **No new dependencies without asking first.** Including dev dependencies and
  transitive ones pulled in deliberately. Say what it buys and what it replaces.
- **Plan before coding when a change touches more than one file.** Say which
  files and why, get agreement, then write.
- **Keep the status service core logic pure and framework-agnostic.** The state
  machine takes a snapshot plus a timestamp and returns a new snapshot. No
  Fastify types, no timers, no I/O inside it — those live at the edges that call
  it. This is what makes SPEC §5's "unit tests on the state machine, nothing
  else" a workable scope.
- **Small, focused commits, one concern each.** Scaffolding, a feature, and a
  refactor are three commits, not one.
- **Never edit `SPEC.md`.**

## Conventions that bite if forgotten

- **Erasable syntax only** in test files and in every module they import: no
  `enum`, no constructor parameter properties, no `namespace`, no `export =`.
  `node --test` strips types instead of compiling them, so those constructs fail
  at run time. `"erasableSyntaxOnly": true` in `tsconfig.base.json` turns each
  of them into a `tsc` error (TS1294) across all three workspaces, so
  `npm run typecheck` catches them — do not remove it. Status values are a
  `const` tuple with a derived union type (`packages/contract/src/index.ts`),
  never an enum. This binds `status-machine.ts` and anything it imports.
- **The service imports its own modules with the `.ts` extension**, hence
  `allowImportingTsExtensions` in `apps/status-service/tsconfig.json`. Node's
  type stripping resolves the real path and does not rewrite `.js` back to
  `.ts`, so the extension in the specifier has to be the one on disk. This is
  the service only; `apps/web` resolves through the bundler and needs neither.
- **`packages/contract` has no build step.** Its `exports` points straight at
  `src/index.ts`, so `apps/web` needs `transpilePackages` in `next.config.ts` and
  the service reads it through `tsx`. Do not add a build script to it.
- **Nothing is compiled to `dist/`.** The service runs through `tsx` in both
  `dev` and `start`; its `build` script is a typecheck. Emitting would drag the
  contract's source outside `rootDir` and break for no gain.
- **`concurrently -k`**: if one app crashes, both stop. That is deliberate — a
  half-dead system is worse than an obvious one.
- **`dotenv-cli` runs with `--no-expand`, repo-wide.** Without it `dotenv-expand`
  treats the `$` separators in a bcrypt hash as variable references and eats
  them: `AUTH_USER_PASSWORD_HASH=$2b$10$xedVEx…` arrives at the app as
  `$2b$10.kU2…`, which never matches any password and reports nothing. Quoting
  does not help — only the flag does. The cost is that `${OTHER_VAR}`
  interpolation is off in `.env` for everyone; there is a note at the top of
  `.env.example` saying so, because the failure is otherwise silent.
- **The request guard is `apps/web/proxy.ts`, not `middleware.ts`.** Next 16
  deprecated and renamed the file convention, and the exported function is
  `proxy` too. The rename matters beyond naming: proxy runs on the Node.js
  runtime and cannot be configured back to Edge, which is what lets `auth.ts`
  stay the single module SPEC §2.6 asks for instead of the usual edge-safe
  `auth.config.ts` split. Its `matcher` is a positive list of guarded pages —
  never a negative lookahead — because SPEC §2.2 depends on it never matching
  `/api/status/*`. Read the header in `proxy.ts` before touching it.
- **Windows is the development machine.** npm scripts must work under `cmd.exe`:
  no `${VAR:-default}`, no POSIX-only shell syntax. Read ports and config from
  `process.env` in code, or let the framework read them.
- **This file is the only CLAUDE.md in the repo.** `next dev` would otherwise
  generate its own `AGENTS.md` and `CLAUDE.md` inside `apps/web`; that is turned
  off with `agentRules: false` in `next.config.ts`. Do not re-enable it. What
  those files were there to say is worth keeping though: **Next 16 differs from
  older training data** — check `node_modules/next/dist/docs/` before assuming an
  API or file convention still holds.
