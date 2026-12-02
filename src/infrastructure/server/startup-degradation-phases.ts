/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { stat } from 'node:fs/promises'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { isAdminEquivalent, resolveAdminRole } from '@/domain/models/app/auth/roles'
import { appRequiresAi } from '@/domain/models/app/requires-ai'
import { appUsesStorage } from '@/domain/models/app/requires-storage'
import { isAiProviderConfigured } from '@/domain/models/process-env/ai/ai-providers'
import {
  parseMcpClientEnv,
  undeclaredAgentMcpServerWarnings,
} from '@/domain/models/process-env/mcp-client'
import {
  parseStorageEnvConfig,
  type StorageEnvConfig,
} from '@/domain/models/process-env/storage/storage'
import {
  describeRootSecretSource,
  provisionRootSecret,
  ROOT_SECRET_ENV_VAR,
} from '@/infrastructure/crypto/root-secret'
import { Database, DatabaseUnownedLive } from '@/infrastructure/database/drizzle/layer'
import { isAiComputeFieldType } from '@/infrastructure/database/generators/ai-field-triggers'
import { AuthRepositoryLive } from '@/infrastructure/database/repositories/auth/auth-repository-live'
import { formatPathForDisplay } from '@/infrastructure/logging/format-path'
import { formatDuration } from '@/infrastructure/logging/startup-summary'
import { collectPostureWarnings, getNodeEnv } from '@/infrastructure/process/env'
import { collectDevModePhases } from '@/infrastructure/server/dev-mode-phases'
import { getTelemetryConfig } from '@/infrastructure/telemetry/telemetry-config'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import type { StartupPhase } from '@/infrastructure/logging/startup-summary'

/**
 * Startup-summary phases that surface a *graceful-degradation* notice — a
 * configuration or runtime choice that disables an optional feature, shown to
 * the operator at boot so the degradation is never silent.
 *
 * Extracted from `server.ts` so the composition root stays under the
 * `max-lines` budget; both helpers are pure functions of the resolved config.
 */

/**
 * Emit the startup phase naming where files are persisted.
 *
 * Keyed directly off `parseStorageEnvConfig()` — the single source of truth for
 * storage resolution, which always resolves to a backend (PostgreSQL with no
 * `STORAGE_PROVIDER` → bytea; SQLite → local files under the data directory;
 * any other value is refused at boot) — and mirroring `databaseStartupLabel`.
 * For local storage the label includes the resolved directory.
 *
 * ── GATED ON THE CONFIG ────────────────────────────────────────────────────
 *
 * An app that declares no bucket, no attachment column and no file-upload form
 * field cannot put a byte in storage, so the row would name a subsystem its
 * operator does not use, and goes silent there — the same silent-skip contract
 * as `collectPublicDirPhases` / `collectAiListenerPhases`. A CLI log output spec
 * (a bucket → the row appears) against a CLI log output spec (nothing → no row).
 */
export const collectStoragePhases = (
  app: Readonly<App>,
  env: ProcessEnvShape
): readonly StartupPhase[] => {
  if (!appUsesStorage(app)) return []
  return [{ label: storageStartupLabel(parseStorageEnvConfig(env)), type: 'success' as const }]
}

/**
 * Build the startup-summary line identifying the active database.
 *
 * - SQLite     → `Database: SQLite (./.sovrium/database.db)` — path runs through
 *                `formatPathForDisplay`, falls back to absolute when the data
 *                dir sits outside cwd; the `:memory:` sentinel passes through.
 * - PostgreSQL → `Database: PostgreSQL`
 */
export const databaseStartupLabel = (config: DatabaseDialectConfig): string =>
  config.dialect === 'sqlite'
    ? `Database: SQLite (${formatPathForDisplay(config.path)})`
    : 'Database: PostgreSQL'

/**
 * Build the startup-summary line identifying the active storage provider,
 * mirroring `databaseStartupLabel`. Secrets are never surfaced — only the
 * provider and a non-sensitive locator (local directory / S3 bucket).
 */
const storageStartupLabel = (config: StorageEnvConfig): string => {
  switch (config.provider) {
    case 'local':
      return `Storage: Local (${formatPathForDisplay(config.directory)})`
    case 's3':
      return `Storage: S3 (${config.bucket})`
    case 'bytea':
      return 'Storage: PostgreSQL (bytea)'
  }
}

/**
 * Emit a warning startup phase when the schema relies on the PL/pgSQL +
 * `pg_notify` AI listeners but the runtime is SQLite.
 *
 * The AI knowledge listener (auto-embed on record change) and AI compute
 * listener (`ai-categorize` / `ai-summary` / …) both require PostgreSQL
 * triggers + `LISTEN` — they self-skip on SQLite (see `ai-knowledge-listener.ts`
 * / `ai-compute-listener.ts`). This phase surfaces that degradation at startup
 * so an operator running an AI-enabled app on the zero-config SQLite engine
 * understands why auto-embedding / auto-compute are inactive, rather than
 * discovering it silently.
 */
export const collectAiListenerPhases = (
  app: Readonly<App>
): Effect.Effect<readonly StartupPhase[], never, Database> =>
  Effect.map(Database, ({ dialect }): readonly StartupPhase[] => {
    if (dialect.kind !== 'sqlite') return []
    const tables = app.tables ?? []
    const hasAiComputeField = tables.some((table) =>
      table.fields.some((field) => isAiComputeFieldType(field.type))
    )
    const hasRagAgents = (app.agents ?? []).length > 0
    if (!hasAiComputeField && !hasRagAgents) return []
    return [
      {
        label: 'AI knowledge listener disabled — requires PostgreSQL',
        type: 'warning' as const,
      },
    ]
  })

/**
 * Emit a warning startup phase when the app USES AI but no provider is chosen.
 *
 * With `AI_PROVIDER` unset an AI-bearing app still boots — that is deliberate
 * declared agents come up INERT, discoverable but not runnable, and
 * an `ai-*` column keeps serving its baseline value rather than erroring. A
 * template deployed without an API key must be a working app with the
 * assistant switched off, never a refusal.
 *
 * That graceful degradation is exactly what makes the notice necessary: from
 * the outside an inert agent looks identical to a working one until someone
 * tries to use it. The label names BOTH consequences, because "AI disabled"
 * alone leaves the operator to guess whether their agents crashed or their
 * `ai-*` columns went null.
 *
 * Gated on the CONFIG in the same way the SMTP phase is: an app that declares
 * no AI surface loses nothing to an unset `AI_PROVIDER`, so warning it would
 * describe a capability it never asked for.
 */
export const collectAiProviderPhases = (
  app: Readonly<App>,
  env: ProcessEnvShape
): readonly StartupPhase[] => {
  if (!appRequiresAi(app) || isAiProviderConfigured(env)) return []
  return [
    {
      label:
        'AI disabled — AI_PROVIDER not set ' +
        '(agents are inert, ai-* fields fall back to their baseline)',
      type: 'warning' as const,
    },
  ]
}

/**
 * Emit one warning per agent and MCP server it names that `MCP_CLIENT_SERVERS`
 * does not declare. The agent starts without that server's tools, and nothing
 * is sent to the server. A malformed declaration is not reported here: the MCP
 * client layer refuses the boot on it.
 */
export const collectMcpClientPhases = (
  app: Readonly<App>,
  env: ProcessEnvShape
): readonly StartupPhase[] => {
  const parsed = parseMcpClientEnv(env)
  if (!parsed.ok) return []
  return undeclaredAgentMcpServerWarnings(app.agents ?? [], parsed.config.servers).map((label) => ({
    label,
    type: 'warning' as const,
  }))
}

/**
 * Emit a success startup phase identifying the static-asset directory, IF one
 * is configured AND the directory exists on disk.
 *
 * Mirrors `databaseStartupLabel` / `storageStartupLabel` — silent when no
 * publicDir is in effect (no flag, no env var, no anchored `./public` next to
 * `app.yaml`), silent when the configured directory does not exist (the route
 * is not mounted either; see `setupPublicDirRoute`). The label uses
 * `formatPathForDisplay` so paths inside CWD render as the friendlier `./public`
 * form, otherwise the absolute path.
 */
export const collectPublicDirPhases = async (
  publicDir: string | undefined
): Promise<readonly StartupPhase[]> => {
  if (!publicDir) return []
  // Stat once at boot; the request-time handler also re-checks for changes.
  // A missing dir → no line (matches the silent-skip mount contract).
  const exists = await stat(publicDir)
    .then((s) => s.isDirectory())
    .catch(() => false)
  if (!exists) return []
  return [
    {
      label: `Public directory: ${formatPathForDisplay(publicDir)}`,
      type: 'success' as const,
    },
  ]
}

/** The `✓ Admin: <email>` row's prefix, which a caller naming the account itself leaves out. */
export const ADMIN_PHASE_PREFIX = 'Admin: '

/**
 * Emit the admin-display banner phase.
 *
 * Three branches, mirroring the silent-skip contract used by
 * `collectPublicDirPhases` / `collectAiListenerPhases`:
 *
 * - `app.auth` is undefined (auth-less app) → silent (no admin concept applies).
 * - An admin exists → emit `✓ Admin: <email>` success phase (lowest-`id` admin
 *   for stable ordering across reboots; see `AuthRepository.findFirstAdmin`).
 * - Auth is configured, no users exist at all → silent. The existing
 *   bootstrap-token banner (`bootstrap-banner.ts`) is the single source of
 *   truth for the "no admin yet" state on a fresh boot; emitting an admin
 *   warning here would duplicate the token banner's `⚠ No admin user —
 *   claim one within 1 hour` message.
 * - Auth is configured, HUMAN users exist but none has `role = 'admin'` → emit
 *   `⚠ No admin user — provision one via 'sovrium admin create'`. This is
 *   the recovery hint for the case where every admin was demoted/deleted but
 *   regular users remain, so the bootstrap-token window is closed (the token
 *   only mints when no human user exists). The count is `countHumanUsers()`,
 *   not `countUsers()`, so synthetic `type='agent'` service identities (no
 *   `auth.account`, can't sign in) declared via `app.agents[]` don't suppress
 *   the still-valid first-admin token banner on a fresh agent-bearing app.
 *
 * Failures of the underlying lookup are swallowed silently — the banner must
 * not regress the rest of the startup pipeline if the Better Auth users table
 * is briefly unavailable. Real configuration failures still surface via
 * `ensureBetterAuthUsersTable` earlier in the boot sequence.
 */
export const collectAdminPhases = (app: Readonly<App>): Promise<readonly StartupPhase[]> => {
  if (!app.auth) return Promise.resolve([])
  // Every admin-equivalent role: the highest-`level` custom role (cloud
  // `operator`, partner `engineer`) so a custom-role superuser is found, AND
  // the built-in `admin` whenever it still ranks as admin-equivalent — which is
  // the role the `AUTH_ADMIN_EMAIL` bootstrap creates. Looking up only the
  // custom top role missed that account on every app declaring custom roles.
  const adminRoles = [
    ...new Set([resolveAdminRole(app), ...(isAdminEquivalent('admin', app) ? ['admin'] : [])]),
  ]
  const program = Effect.gen(function* () {
    const repo = yield* AuthRepository
    const found = yield* Effect.forEach(adminRoles, (role) => repo.findFirstAdmin(role))
    const admin = found.find((candidate) => candidate !== undefined)
    if (admin) {
      return [{ label: `${ADMIN_PHASE_PREFIX}${admin.email}`, type: 'success' as const }] as const
    }
    // No admin found. Distinguish "no human users yet" (silent — bootstrap-token
    // banner owns the message) from "human users exist but none are admin"
    // (operator recovery warning). Agent service users are excluded so an
    // agent-bearing fresh app stays in the token-banner branch.
    const userCount = yield* repo.countHumanUsers
    if (userCount === 0) return [] as const
    return [
      {
        label: "No admin user — provision one via 'sovrium admin create'",
        type: 'warning' as const,
      },
    ] as const
  }).pipe(
    // The banner is printed at boot, outside the server runtime that owns the
    // client, so the repository reads the unowned database.
    Effect.provide(Layer.provide(AuthRepositoryLive, DatabaseUnownedLive)),
    // effect-swallow: stated in the doc comment above — this only decides whether the startup BANNER prints an admin line, and a banner lookup must not regress the boot it is describing. A real misconfiguration is caught earlier, by the Better Auth users-table check.
    Effect.orElseSucceed(() => [] as readonly StartupPhase[])
  )
  return Effect.runPromise(program)
}

/**
 * Emit a `✓ Telemetry:` success phase per ACTIVE observability signal, naming
 * the destination HOST ONLY.
 *
 * Mirrors the silent-skip contract of `collectStoragePhases` /
 * `collectPublicDirPhases`: a disabled signal contributes NO line. The DSN key
 * and `OTEL_EXPORTER_OTLP_HEADERS` values are NEVER rendered — the host is
 * parsed from the DSN / OTLP endpoint (`config.*.host`), which the domain parser
 * already stripped of credentials. Performance appends its sample percentage;
 * logs are tagged `(OTLP)`.
 */
export const collectTelemetryPhases = (): readonly StartupPhase[] => {
  const config = getTelemetryConfig()
  const errorsHost = config.errorReporting?.dsn.host

  const errorPhase: readonly StartupPhase[] = errorsHost
    ? [{ label: `Telemetry: errors → ${errorsHost}`, type: 'success' as const }]
    : []
  const logPhase: readonly StartupPhase[] = config.logExport
    ? [{ label: `Telemetry: logs → ${config.logExport.host} (OTLP)`, type: 'success' as const }]
    : []
  const performancePhase: readonly StartupPhase[] =
    config.performance && errorsHost
      ? [
          {
            label: `Telemetry: performance → ${errorsHost} (${Math.round(
              config.performance.sampleRate * 100
            )}% sampled)`,
            type: 'success' as const,
          },
        ]
      : []

  return [...errorPhase, ...logPhase, ...performancePhase]
}

/**
 * Assemble the ordered startup phases: optional posture ⚠ warnings → ✓ Mode
 * → ✓ Encryption key → infra → CSS → ready. `renderStartupSummary` groups all `warning` phases
 * ahead of `success` phases, so the ⚠ surfaces above the banner while `✓ Mode:`
 * leads the success block.
 *
 * The insecure-env warning is collected here ("silent in dev, loud in prod via
 * banner"); `✓ Mode:` reflects `getNodeEnv()` with an unset value displayed as
 * `development`. Extracted from `server.ts` to keep the composition root under
 * the `max-lines` / `max-statements` budgets.
 */
export const collectRootSecretPhases = (
  app: Readonly<App>,
  env: ProcessEnvShape
): readonly StartupPhase[] => {
  const resolution = provisionRootSecret()
  const reported: StartupPhase = {
    label: `Encryption key: ${describeRootSecretSource(resolution, formatPathForDisplay)}`,
    type: 'success' as const,
  }
  // The one shape where the key and the data it protects do NOT share a fate: an
  // external database outlives the container filesystem, so a freshly-generated
  // key means every connection token written before this restart just became
  // unreadable — and will again on the next one. Nothing else in the system
  // notices, which is precisely why it is said out loud here.
  //
  // `connections[]` is the third condition and it is not decoration: connection
  // tokens are the ONLY thing sealed with the root secret, so an app that
  // declares none has nothing durable encrypted with the key that just changed.
  // Warning it about a loss it cannot suffer is the noise this whole pass
  // exists to remove.
  const ephemeral: readonly StartupPhase[] =
    resolution.source === 'generated' &&
    (env['DATABASE_URL'] ?? '') !== '' &&
    (app.connections ?? []).length > 0
      ? [
          {
            label:
              'Encryption key was generated on this boot while DATABASE_URL points at an external database — ' +
              `set ${ROOT_SECRET_ENV_VAR} to a fixed value so stored connection tokens survive a restart`,
            type: 'warning' as const,
          },
        ]
      : []
  return [...ephemeral, reported]
}

export const buildStartupPhases = (params: {
  readonly app: Readonly<App>
  readonly infraPhases: readonly StartupPhase[]
  readonly cssLabel: string
  readonly durationMs: number
  readonly bindHost?: string
  readonly env: ProcessEnvShape
}): readonly StartupPhase[] => {
  const mode = getNodeEnv() === 'production' ? 'production' : 'development'
  return [
    ...collectPostureWarnings(params.bindHost),
    ...collectDevModePhases(params.bindHost, params.env),
    { label: `Mode: ${mode}`, type: 'success' as const },
    ...collectRootSecretPhases(params.app, params.env),
    ...params.infraPhases,
    { label: params.cssLabel, type: 'success' as const },
    { label: `Server ready in ${formatDuration(params.durationMs)}`, type: 'success' as const },
  ]
}
