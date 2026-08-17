/**
 * Environment for the status service, read and validated once at boot.
 *
 * Everything comes from the one root `.env`, injected by dotenv-cli (SPEC.md
 * §4), so this module only reads `process.env` — it never loads a file.
 *
 * The rule throughout is fail fast with a message a reviewer can act on. A
 * misconfigured service that boots and then misbehaves is much harder to
 * diagnose than one that refuses to start.
 */

export interface ServiceConfig {
  port: number;
  intervalMs: number;
  serviceToken: string;
}

/**
 * Parse a numeric variable. Unset falls back to the default; set-but-invalid
 * throws rather than falling back, because a typo'd `STATUS_INTERVAL_MS` that
 * silently runs at 60s is exactly the confusion §2.9 exists to prevent.
 */
function readPositiveNumber(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number, got "${raw}".`);
  }

  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServiceConfig {
  const serviceToken = env.SERVICE_TOKEN;

  // Required, with no default. If this were undefined, a request arriving with
  // no x-service-token header would compare `undefined === undefined` in the
  // guard and pass — silently unguarding every endpoint (§2.5).
  if (serviceToken === undefined || serviceToken === '') {
    throw new Error('SERVICE_TOKEN is not set. Run `npm run setup` and check the root .env.');
  }

  return {
    port: readPositiveNumber(env, 'STATUS_SERVICE_PORT', 4000),
    intervalMs: readPositiveNumber(env, 'STATUS_INTERVAL_MS', 60_000),
    serviceToken,
  };
}
