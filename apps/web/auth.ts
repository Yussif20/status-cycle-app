/**
 * The whole of authentication, in one module (SPEC.md §2.6).
 *
 * §2.6 asks for a single `auth.ts` shared by server components, route handlers
 * and the request guard. The usual Auth.js v5 shape is two files — an
 * edge-safe `auth.config.ts` plus a Node-only `auth.ts` — and that split exists
 * only to keep bcrypt and the Credentials provider out of the Edge bundle that
 * middleware used to run in. Next 16 runs `proxy.ts` on the Node.js runtime and
 * does not let you configure it otherwise, so there is no Edge bundle to keep
 * anything out of, and no reason to split. `proxy.ts` imports this file
 * directly.
 *
 * One seeded user, credentials read from the environment, password stored
 * hashed. Deliberately the smallest thing that is still a real login rather
 * than a hardcoded password comparison.
 */

import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { compare } from 'bcryptjs';

/**
 * Read a required variable, or fail with something a reviewer can act on.
 * Same contract as `apps/status-service/src/config.ts`: a misconfigured app
 * that starts and then misbehaves is much harder to diagnose than one that
 * refuses to start.
 *
 * The `.env.example` pointer in the message is load-bearing. `npm run setup`
 * never overwrites an existing `.env`, so anyone carrying a `.env` from before
 * login existed has a file with none of these keys in it, and no prompt to go
 * looking.
 */
function required(name: string): string {
  const value = process.env[name];

  if (value === undefined || value === '') {
    throw new Error(
      `${name} is not set. It is in .env.example — if your .env predates the ` +
        'login work, copy the AUTH_* block across by hand, because ' +
        '`npm run setup` never overwrites an existing .env.',
    );
  }

  return value;
}

/** `$2b$10$` followed by the 53-character salt-and-digest body. */
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

/**
 * Read the password hash, and check it still looks like one.
 *
 * This exists for a single failure mode, and it is a nasty one. `dotenv-expand`
 * treats the `$` separators in a bcrypt hash as variable references and eats
 * the segments after them — `$2b$10$xedVEx…` arrives as `$2b$10.kU2…` — so the
 * root npm scripts pass `--no-expand`. Drop that flag, or run `next dev`
 * without the root wrapper, and `compare` simply returns false for every
 * password. It does not throw. There is nothing in the logs. The login form
 * just never works.
 *
 * Worse, it is not even consistent: expansion only mangles the hash when the
 * salt starts with a letter, which is about four times in five. The same bug
 * reproduces on most machines and mysteriously does not on the rest.
 *
 * A shape check turns all of that into one sentence at startup.
 */
function requiredBcryptHash(name: string): string {
  const value = required(name);

  if (!BCRYPT_HASH.test(value)) {
    throw new Error(
      `${name} is not a bcrypt hash: "${value}". The usual cause is variable ` +
        'expansion eating the $ separators — check that the root npm script ' +
        'still passes --no-expand to dotenv-cli, and that you are running via ' +
        'the root `npm run dev` rather than starting Next directly. ' +
        'Generate a fresh hash with: npx bcrypt "your-password" 10',
    );
  }

  return value;
}

// Read at module scope, so a missing key fails the build and every request
// rather than waiting to surface on someone's first sign-in attempt.
const seededUser = {
  id: 'seed-user',
  email: required('AUTH_USER_EMAIL'),
  passwordHash: requiredBcryptHash('AUTH_USER_PASSWORD_HASH'),
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  // Auth.js would read AUTH_SECRET from the environment by itself, but a
  // missing one then surfaces as a MissingSecret thrown somewhere inside the
  // library on first use. Reading it here puts all three keys behind the same
  // message, naming the file to copy them from.
  secret: required('AUTH_SECRET'),

  // No database (§2.6). The session is a signed JWT in a cookie, so there is
  // nothing to store, migrate, or clean up.
  session: { strategy: 'jwt' },

  // Auth.js ships its own sign-in page at /api/auth/signin; this points every
  // route that would send someone there — the guard in `proxy.ts`, and
  // `signIn`'s own error redirects — at ours instead.
  pages: { signIn: '/login' },

  // Self-hosted behind no reverse proxy. Auth.js only infers its own URL
  // automatically in dev; without this, the production build started by
  // `npm start` refuses every request with UntrustedHost.
  trustHost: true,

  providers: [
    Credentials({
      credentials: { email: {}, password: {} },

      async authorize(credentials) {
        const email = credentials.email;
        const password = credentials.password;

        // The shape is not guaranteed at compile time — this is form data.
        if (typeof email !== 'string' || typeof password !== 'string') return null;

        // Both checks always run. Returning early on a wrong email would skip
        // the bcrypt compare and make a wrong address answer measurably faster
        // than a wrong password.
        const emailMatches = email.trim().toLowerCase() === seededUser.email.toLowerCase();
        const passwordMatches = await compare(password, seededUser.passwordHash);

        if (!emailMatches || !passwordMatches) return null;

        return { id: seededUser.id, email: seededUser.email };
      },
    }),
  ],
});
