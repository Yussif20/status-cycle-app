# Both apps in one container, on purpose.
#
# SPEC.md §5 puts deployment out of scope, so nothing here is required by the
# spec — but everything here is constrained by it. Three decisions in SPEC.md
# dictate this shape and none of them are negotiable from out here:
#
#   §2.7  The service holds the status and its timer in memory. Exactly one
#         instance, always on. No serverless, no autoscaling, no replicas.
#   §2.5  The service binds 127.0.0.1 and the browser never reaches it. So the
#         two processes have to share a network namespace — which means one
#         container, not two. Splitting them would force the service onto a
#         public address and undo the decision.
#   §4    One root .env feeds both apps. Here there is no .env at all: the host
#         injects the environment, and `dotenv-cli` is silent about the missing
#         file and never overrides a real variable, so `npm start` works
#         unchanged.
#
# Node 24 is a hard floor — `engines` plus engine-strict=true in .npmrc.

FROM node:24-slim

WORKDIR /app

# Own the tree as `node` before anything lands in it, rather than a recursive
# chown afterwards that would duplicate every file into another layer.
RUN chown node:node /app
USER node

# The manifests alone first, so a source-only change does not reinstall.
# npm ci needs every workspace's package.json present, not just the root's.
COPY --chown=node:node package.json package-lock.json .npmrc ./
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node apps/status-service/package.json apps/status-service/
COPY --chown=node:node packages/contract/package.json packages/contract/

# --include=dev is load-bearing twice, and dropping it breaks the image in two
# different ways: tailwindcss and typescript are needed to *build*, and tsx is
# needed to *run*. The service has no dist/ — `npm start` executes its
# TypeScript source through tsx, exactly as `npm run dev` does.
#
# Which also means the usual `npm prune --omit=dev` after the build is not
# available here: it would take tsx with it and leave the service unable to
# start. The cache clean has to share this RUN, or the cache is already in the
# layer by the time a later step deletes it.
RUN npm ci --include=dev && npm cache clean --force

COPY --chown=node:node . .

# The build needs a full environment, because apps/web/auth.ts and
# apps/web/lib/status-service.ts read and validate their config at module scope
# — deliberately, so a missing key fails the build rather than surfacing later
# as a broken dashboard. Without these, `next build` stops at
# `AUTH_USER_EMAIL is not set.`
#
# These are RUN-line prefixes rather than ENV, so they exist for this command
# and no longer. A variable missing at run time then still fails fast with the
# message it is supposed to, instead of silently inheriting a placeholder.
#
# They cannot leak into the output either: both modules read process.env[name]
# by dynamic key, which no bundler can inline, and neither is client code.
#
# The hash below is the public one from .env.example. It has to be a real
# bcrypt shape or auth.ts's startup check rejects it, and it is single-quoted
# so /bin/sh does not read the $ separators as variables — the same failure
# that --no-expand exists to prevent everywhere else in this repo.
RUN STATUS_SERVICE_URL=http://127.0.0.1:4000 \
    SERVICE_TOKEN=build-placeholder \
    AUTH_SECRET=build-placeholder \
    AUTH_USER_EMAIL=build@example.com \
    AUTH_USER_PASSWORD_HASH='$2b$10$xedVEx63r85poK8mSNkni.kU2ZqSKBTGYDp2Ua1AsvO3inu.RnCFi' \
    npm run build

# After the install, so `npm ci --include=dev` above is not second-guessed by it.
ENV NODE_ENV=production

# Only the web app is published. The status service listens on 127.0.0.1:4000
# inside this namespace and is unreachable from outside it (§2.5).
EXPOSE 3000

CMD ["npm", "start"]
