/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Boot one capture host × dataset, as a scoped resource.
 *
 * ## The order, and why each step is where it is
 *
 * 1. **A temp copy of the config tree** (`.sovrium/` and `node_modules/`
 *    skipped). A booted host writes into its config directory — a search input
 *    alone leaves `public/sovrium-search/` behind — and the capture must never
 *    dirty `src/templates/`.
 * 2. **`sovrium validate`** on the copy. A refused config skips the host loudly
 *    instead of producing a corpus of error pages.
 * 3. **Per-run secrets**: `AUTH_SECRET`, the bootstrap admin's password and the
 *    seed password are generated here and never written to a file.
 * 4. **`sovrium seed --today <clock day>`** (seeded only), with
 *    `SOVRIUM_DEV_CLOCK` set, so `{{today-3d}}` and the server's "today" agree.
 * 5. **The viewer pre-step**: no route grants the console's read-only tier, so
 *    a viewer found by address only is given `admin-viewer` in SQL on the temp
 *    database — the same statement the console specs use. A seed that already
 *    writes `role: admin-viewer` needs no grant.
 * 6. **Boot** `sovrium start` on a free port (also its `BASE_URL`) with `RATE_LIMIT_WINDOW_SECONDS=1`
 *    (a 429 makes a capture INVALID), no `--watch`, a temp data dir, the host's
 *    `behaviour-env.json` and the run's services; readiness off the banner,
 *    then `/api/health`. The base URL is the banner's own `http://localhost:<port>`:
 *    the server listens on `localhost` only, and `127.0.0.1` is refused.
 *    A `never` variable from `behaviour-env.json` in the inherited environment
 *    refuses the boot outright.
 *
 * The child is started by `CommandService.start` inside the caller's scope, so
 * closing the scope — success, failure, a timeout or an operator's `^C` —
 * SIGTERMs then SIGKILLs it; the temp directory is acquired FIRST, so it is
 * released LAST, after the server that was using it is gone.
 */

import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Database } from 'bun:sqlite'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { printJournal } from '@/infrastructure/logging/cli-output'
import { DEV_CLOCK_ENV } from '../../../lib/dev-clock'
import { REPO_ROOT } from '../../../lib/drift/walk'
import { spawn, start } from '../../../lib/effect/command-service'
import { waitForReady, watchBanner } from '../../../lib/server-boot'
import { previewAdminEmail, type PreviewAuthEnv } from '../../../lib/template-hosts'
import { aiMockControlOf, type AiMockControl } from './ai-mock'
import { forbiddenInherited, resolveEnvValues, type HostProfile } from './host-profile'
import { withHarnessUsers } from './host-seed'
import type { Dataset } from './scenario-schema'

/** A cold boot with migrations on a loaded machine. */
const BOOT_TIMEOUT_MS = 120_000

/** `validate` and `seed` are one-shot commands; a hang is a wedge, not a slow run. */
const COMMAND_TIMEOUT_MS = 180_000

const CLI = join(REPO_ROOT, 'src', 'cli', 'index.ts')

export class HostBootError extends Data.TaggedError('HostBootError')<{
  readonly host: string
  readonly stage: 'copy' | 'validate' | 'seed' | 'viewer' | 'boot'
  readonly message: string
}> {}

export interface RunSecrets {
  readonly authSecret: string
  readonly adminPassword: string
  readonly seedPassword: string
}

export interface BootedHost {
  readonly baseUrl: string
  readonly dataDir: string
  readonly admin: { readonly email: string; readonly password: string }
  readonly seedPassword: string
  /** The server's recent output, for a failure message. */
  readonly tail: () => string
  /** The AI mock's control API, when the run booted with `--ai mock` (`aiMock` steps). */
  readonly aiMock?: AiMockControl
}

export interface BootOptions {
  readonly clock: string
  readonly seedDay: string
  readonly keepData: boolean
  /** Service variables (`--smtp`, `--ai`) every host of the run receives. */
  readonly serviceEnv?: Readonly<Record<string, string>>
  /**
   * An absolute config directory to copy instead of the profile's own — the
   * round trip boots the scratch copy its imports wrote into (`round-trip.ts`).
   */
  readonly sourceDir?: string
  /**
   * The port to bind instead of a fresh free one. The round trip boots one
   * config several times and compares the renders, and a page that prints
   * `$app.origin` would otherwise differ by its port alone.
   */
  readonly port?: number
}

/**
 * Fresh secrets for one boot. The passwords carry every character class a
 * password policy can ask for, so no host refuses its own bootstrap admin.
 */
export const generateSecrets = (random: (n: number) => Buffer = randomBytes): RunSecrets => ({
  authSecret: random(32).toString('hex'),
  adminPassword: `Cap-${random(9).toString('base64url')}-9a`,
  seedPassword: `Seed-${random(9).toString('base64url')}-7b`,
})

/**
 * A port the OS considers free right now: bound on 0, read, released. The
 * window before the host binds it is a few hundred milliseconds; a collision
 * there fails the boot loudly (the banner never comes), it never captures the
 * wrong server.
 */
export const freePort = (): number => {
  const probe = Bun.serve({ port: 0, hostname: 'localhost', fetch: () => new Response('') })
  const { port } = probe
  void probe.stop(true)
  if (port === undefined) throw new Error('the OS assigned no port')
  return port
}

/** Copy everything but a data dir and installed packages. */
export const copyFilter = (source: string): boolean => {
  const name = basename(source)
  return name !== '.sovrium' && name !== 'node_modules'
}

/**
 * The host's environment: the parent's, minus what would point it elsewhere
 * (a `DATABASE_URL` would select Postgres, a `PORT` would collide), plus the
 * run's clock, data dir, rate-limit window and auth.
 */
export const hostEnv = (input: {
  readonly parent: Readonly<Record<string, string | undefined>>
  readonly host: string
  readonly root: string
  readonly clock: string
  readonly secrets: RunSecrets
  /** The host's `behaviour-env.json` `env`, then the run's services. */
  readonly extra?: Readonly<Record<string, string>>
  /** The port the host binds; its auth base URL is `http://localhost:<port>`. */
  readonly port: number
}): Record<string, string> => {
  const dropped = new Set([
    'DATABASE_URL',
    'PORT',
    'APP_SCHEMA',
    'SOVRIUM_DATA_DIR',
    'SOVRIUM_LOCK_DIR',
    // A shell's HOSTNAME is the machine name; inherited, the server would bind there.
    'HOSTNAME',
    'SMTP_HOST',
    'SMTP_PORT',
    'AI_PROVIDER',
    'AI_BASE_URL',
    'AI_API_KEY',
    'AI_MODEL',
  ])
  const inherited = Object.fromEntries(
    Object.entries(input.parent).flatMap(([k, v]) =>
      v === undefined || dropped.has(k) || k.startsWith('AUTH_') ? [] : [[k, v]]
    )
  )
  const auth: PreviewAuthEnv = {
    AUTH_SECRET: input.secrets.authSecret,
    AUTH_ADMIN_EMAIL: previewAdminEmail(input.host),
    AUTH_ADMIN_PASSWORD: input.secrets.adminPassword,
    AUTH_ADMIN_NAME: 'Capture Admin',
  }
  return {
    ...inherited,
    NODE_ENV: 'development',
    PORT: String(input.port),
    // Better Auth builds every redirect and every mailed link from BASE_URL, and
    // falls back to `http://localhost:${PORT}` — so `PORT=0` would mail links to
    // port 0 (ERR_UNSAFE_PORT). The port is therefore chosen here, free, and named
    // twice.
    BASE_URL: `http://localhost:${String(input.port)}`,
    RATE_LIMIT_WINDOW_SECONDS: '1',
    [DEV_CLOCK_ENV]: input.clock,
    SOVRIUM_DATA_DIR: join(input.root, 'data'),
    SOVRIUM_LOCK_DIR: join(input.root, 'lock'),
    SOVRIUM_SEED_PASSWORD: input.secrets.seedPassword,
    ...input.extra,
    ...auth,
  }
}

/** The console-viewer grant, SQLite spelling (the auth tables are flattened with `auth_`). */
export const VIEWER_GRANT_SQL = "UPDATE auth_user SET role = 'admin-viewer' WHERE email = ?"

const failure =
  (host: string, stage: HostBootError['stage']) =>
  (cause: unknown): HostBootError =>
    new HostBootError({
      host,
      stage,
      message: cause instanceof Error ? cause.message : String(cause),
    })

const runCli = (
  host: string,
  stage: 'validate' | 'seed',
  args: readonly string[],
  env: Record<string, string>
) =>
  spawn(['bun', 'run', CLI, ...args], {
    env,
    cwd: REPO_ROOT,
    throwOnError: false,
    timeout: COMMAND_TIMEOUT_MS,
  }).pipe(
    Effect.mapError(failure(host, stage)),
    Effect.flatMap((result) =>
      result.exitCode === 0
        ? Effect.void
        : Effect.fail(
            new HostBootError({
              host,
              stage,
              message: `sovrium ${args[0] ?? ''} exited ${String(result.exitCode)}:\n${`${result.stdout}\n${result.stderr}`.trim().slice(-2000)}`,
            })
          )
    )
  )

const grantViewer = (host: string, dataDir: string, email: string) =>
  Effect.try({
    try: () => {
      const db = new Database(join(dataDir, 'database.db'))
      try {
        return db.query(VIEWER_GRANT_SQL).run(email).changes
      } finally {
        db.close()
      }
    },
    catch: failure(host, 'viewer'),
  }).pipe(
    Effect.flatMap((changes) =>
      changes === 1
        ? Effect.void
        : Effect.fail(
            new HostBootError({
              host,
              stage: 'viewer',
              message: `no seeded user ${email} to grant admin-viewer`,
            })
          )
    )
  )

/** Boot `profile` on `dataset` inside the caller's scope. */
export const bootHost = (profile: HostProfile, dataset: Dataset, options: BootOptions) =>
  Effect.gen(function* () {
    const { host } = profile
    const root = yield* Effect.acquireRelease(
      Effect.try({
        try: () => mkdtempSync(join(tmpdir(), `sovrium-behaviour-${host}-`)),
        catch: failure(host, 'copy'),
      }),
      (dir) =>
        Effect.sync(() => {
          if (options.keepData) printJournal('behaviour', `Kept ${host}'s temp copy at ${dir}`)
          else rmSync(dir, { recursive: true, force: true })
        })
    )
    const configDir = join(root, 'config')
    yield* Effect.try({
      try: () =>
        cpSync(options.sourceDir ?? join(REPO_ROOT, profile.dir), configDir, {
          recursive: true,
          filter: copyFilter,
        }),
      catch: failure(host, 'copy'),
    })
    const configFile = join(configDir, 'app.yaml')
    // The capture's own accounts go into the COPY's seed, never the template's.
    if (dataset === 'seeded' && profile.harnessUsers.length > 0)
      yield* Effect.try({
        try: () => {
          const usersFile = join(configDir, 'seed', 'users.yaml')
          const parsed: unknown = existsSync(usersFile)
            ? Bun.YAML.parse(readFileSync(usersFile, 'utf8'))
            : {}
          writeFileSync(
            usersFile,
            `${JSON.stringify(withHarnessUsers(parsed, profile.harnessUsers), null, 2)}\n`
          )
        },
        catch: failure(host, 'seed'),
      })
    const secrets = generateSecrets()
    const forbidden = forbiddenInherited(profile.behaviourEnv.never, process.env)
    if (forbidden.length > 0)
      return yield* new HostBootError({
        host,
        stage: 'copy',
        message: `refusing to boot: ${forbidden.join(', ')} is set, and ${host}'s behaviour-env.json forbids it`,
      })
    const port =
      options.port ?? (yield* Effect.try({ try: freePort, catch: failure(host, 'boot') }))
    const env = hostEnv({
      port,
      parent: process.env,
      host,
      root,
      clock: options.clock,
      secrets,
      extra: {
        ...resolveEnvValues(profile.behaviourEnv.env, () => randomBytes(24).toString('hex')),
        ...options.serviceEnv,
      },
    })
    yield* runCli(host, 'validate', ['validate', configFile], env)
    if (dataset === 'seeded') {
      yield* runCli(host, 'seed', ['seed', configFile, '--today', options.seedDay], env)
      if (profile.viewerEmail !== undefined && profile.viewerNeedsGrant)
        yield* grantViewer(host, env.SOVRIUM_DATA_DIR as string, profile.viewerEmail)
    }
    const child = yield* start(['bun', 'run', CLI, 'start', configFile], {
      env,
      cwd: REPO_ROOT,
      inherit: false,
    }).pipe(Effect.mapError(failure(host, 'boot')))
    const watch = yield* Effect.tryPromise({
      try: () => watchBanner(child, host, BOOT_TIMEOUT_MS, { keepDraining: true, keepHost: true }),
      catch: failure(host, 'boot'),
    })
    yield* Effect.tryPromise({
      try: () => waitForReady(watch.url, host),
      catch: failure(host, 'boot'),
    })
    printJournal('behaviour', `${host} (${dataset}) listening on ${watch.url}`)
    const aiMock = aiMockControlOf(options.serviceEnv)
    const booted: BootedHost = {
      baseUrl: watch.url,
      dataDir: env.SOVRIUM_DATA_DIR as string,
      admin: { email: env.AUTH_ADMIN_EMAIL as string, password: secrets.adminPassword },
      seedPassword: secrets.seedPassword,
      tail: watch.tail,
      ...(aiMock === undefined ? {} : { aiMock }),
    }
    return booted
  })
