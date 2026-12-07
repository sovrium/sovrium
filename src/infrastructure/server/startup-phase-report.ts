/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The startup banner: collect every phase, then render it once.
 *
 * The phases come from three places — the database chain, the degradation
 * probes, and the public-directory check — and the only thing this module does
 * is gather them and hand the result to `renderStartupSummary`.
 */

import { Effect } from 'effect'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { ServerEnv } from '@/application/ports/services/server-env'
import { LOGIN_RELATIVE_PATH } from '@/application/use-cases/admin/embedded-app-mount'
import { appRequiresEmail } from '@/domain/models/app'
import { mountHref } from '@/domain/models/app/admin/mount-hrefs'
import { hasStrategy } from '@/domain/models/app/auth'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { DRAFT_LANGUAGES_BANNER_LINE } from '@/domain/models/process-env/pages-preview'
import { compileCSS, type CompiledCSS } from '@/infrastructure/css/compiler'
import { DatabaseUnownedLive } from '@/infrastructure/database/drizzle/layer'
import { logInfo } from '@/infrastructure/logging/logger'
import {
  renderStartupSummary,
  startupSummaryParts,
  type StartupPhase,
  type StartupSummaryParts,
} from '@/infrastructure/logging/startup-summary'
import { isEmailConfigured } from '@/infrastructure/process/env'
import { isPublicOrigin } from '@/infrastructure/process/security-posture'
import { getSovriumVersion, getSovriumVersionSync } from '@/infrastructure/process/version'
import { adminMountsFor } from '@/infrastructure/server/admin-mounts'
import { applyBootstrapTokenToSummary } from '@/infrastructure/server/bootstrap-banner'
import { collectHreflangOriginPhases } from '@/infrastructure/server/hreflang-origin-phases'
import { PREVIEW_BANNER_LINE } from '@/infrastructure/server/middleware/preview-gate'
import { collectSignUpExposurePhases } from '@/infrastructure/server/sign-up-exposure-phases'
import { runDatabaseStartup } from '@/infrastructure/server/startup-database'
import {
  ADMIN_PHASE_PREFIX,
  collectAdminPhases,
  collectAiListenerPhases,
  collectAiProviderPhases,
  collectMcpClientPhases,
  collectPublicDirPhases,
  collectStoragePhases,
  collectTelemetryPhases,
} from '@/infrastructure/server/startup-degradation-phases'
import type { DatabaseStartupReport } from '@/application/ports/services/server-factory'
import type { StartupReport } from '@/application/ports/services/server-instance'
import type { CSSCompilationError } from '@/domain/errors/css-compilation-error'
import type { App } from '@/domain/models/app'
import type {
  AuthConfigRequiredForUserFields,
  SchemaInitializationError,
} from '@/infrastructure/database/schema/schema-initializer'
import type { ServerConfig } from '@/infrastructure/server/server-config'

/**
 * Read Sovrium's build version (build-time define, package.json fallback).
 */
const getPackageVersion = (): Effect.Effect<string, never> =>
  // effect-promise: total -- `getSovriumVersion` wraps its `package.json` read in a try/catch and falls back to the build-time define, so it always resolves a string.
  Effect.promise(() => getSovriumVersion())

/**
 * The database rows of the banner, and who actually earned them.
 *
 * Two cases. A `report` means the caller ran the chain for this process already
 * and handed back what it produced — reuse the rows, run nothing; that is what
 * `startServer` does, hoisting the chain ahead of its render pass. Otherwise
 * this IS the process's one run.
 *
 * There is no third case. A render does not create a server at all
 * (`render-app.ts`), so every caller reaching here is a real boot, and no
 * branch returns no rows.
 *
 * SQLite is a real, zero-config database — there is no "DATABASE_URL not
 * set → skip database" branch. The dialect resolver picks PostgreSQL
 * when `DATABASE_URL` is set and SQLite (`./.sovrium/database.db` by default)
 * otherwise; the chain always runs migrations → schema → seeds.
 */
const collectDatabasePhases = (
  app: App,
  report: DatabaseStartupReport | undefined
): Effect.Effect<
  readonly StartupPhase[],
  AuthConfigRequiredForUserFields | SchemaInitializationError | Error
> => {
  if (report) return Effect.succeed(report.phases)
  return Effect.flatMap(ProcessEnv, (env) =>
    runDatabaseStartup(app, parseDatabaseDialectConfig(env))
  )
}

/**
 * The CSS line of the startup report. "loaded from file" is the pre-compiled
 * fast path; "compiled" is the default ("from cache" when an earlier boot's
 * compile of the same inputs was reused); and a compile that had to set a stale
 * pre-compiled file aside says so, because the operator who ran `sovrium
 * build` expects the first and needs to know why they got the second.
 */
const cssStartupLabel = (result: CompiledCSS, sizeKB: number): string => {
  if (result.precompiled) return `CSS loaded from file (${sizeKB} KB)`
  if (result.staleIgnored) return `CSS compiled (${sizeKB} KB, stale pre-compiled file ignored)`
  if (result.reused) return `CSS compiled (${sizeKB} KB) from cache`
  return `CSS compiled (${sizeKB} KB)`
}

/**
 * The `Email sending disabled` warning, or nothing.
 *
 * Warned when SMTP is unconfigured AND email is LOAD-BEARING for this app
 * (magic link, email OTP, `requireEmailVerification`, an `email` automation
 * action, an agent granted `email.send`) — see `appRequiresEmail` for why a
 * bare `emailAndPassword` app stays quiet on a developer machine. On a public
 * origin that bare app is warned too: every password reset its users ask for
 * would be dropped. When unconfigured, outgoing email is disabled (printed
 * whole on a strictly local server, one line elsewhere) rather than routed to
 * a local fallback transport.
 */
const collectSmtpPhases = (app: App): readonly StartupPhase[] => {
  if (isEmailConfigured()) return []
  const passwordResetsOnPublicOrigin = isPublicOrigin() && hasStrategy(app.auth, 'emailAndPassword')
  return appRequiresEmail(app) || passwordResetsOnPublicOrigin
    ? [
        {
          label: 'Email sending disabled — SMTP not configured (set SMTP_HOST to enable)',
          type: 'warning' as const,
        },
      ]
    : []
}

/**
 * Collect startup phases from infrastructure initialization
 */
const collectInfraPhases = (
  app: App,
  databaseStartup: DatabaseStartupReport | undefined
): Effect.Effect<
  {
    readonly phases: readonly StartupPhase[]
    readonly cssSizeKB: number
    readonly cssLabel: string
  },
  CSSCompilationError | AuthConfigRequiredForUserFields | SchemaInitializationError | Error
> =>
  Effect.gen(function* () {
    const databasePhases = yield* collectDatabasePhases(app, databaseStartup)
    const env: ProcessEnvShape = yield* ProcessEnv

    // Admin display phase — emitted right after the database phase so the
    // operator sees the admin email and the data location side-by-side. See
    // `collectAdminPhases` for the three-branch contract (silent on auth-less
    // apps, silent on fresh boots where the bootstrap-token banner is the
    // source of truth, ✓ when an admin exists, ⚠ when users exist but no
    // admin does).
    // effect-promise: total -- `collectAdminPhases` returns early for an app with no auth and otherwise ends its program in `Effect.orElseSucceed(() => [])`; a banner lookup must not regress the rest of the startup pipeline.
    const adminPhases = yield* Effect.promise(() => collectAdminPhases(app))

    // SMTP check — see collectSmtpPhases.
    const smtpPhases = collectSmtpPhases(app)

    // AI-provider check — the same shape as the SMTP one and placed beside it
    // on purpose: both name a subsystem the config asked for and the
    // environment did not supply. See collectAiProviderPhases.
    const aiProviderPhases = collectAiProviderPhases(app, env)

    // An agent naming an MCP server the environment does not declare starts
    // without its tools. See collectMcpClientPhases.
    const mcpClientPhases = collectMcpClientPhases(app, env)

    // A multi-language app with no BASE_URL publishes no hreflang alternates.
    // See collectHreflangOriginPhases.
    const hreflangPhases = collectHreflangOriginPhases(app, (yield* ServerEnv).baseUrl, env)

    // Open sign-up exposure — which tables a stranger reaches by registering.
    // See collectSignUpExposurePhases.
    const signUpExposurePhases = collectSignUpExposurePhases(app)

    // Storage check — see collectStoragePhases for the contract.
    const storagePhases = collectStoragePhases(app, env)

    // Telemetry destinations — a
    // `✓ Telemetry:` line per active signal, host-only, silent when off.
    const telemetryPhases = collectTelemetryPhases()

    // AI-listener degradation notice — see collectAiListenerPhases.
    // The boot reports it before a server runtime owns the client: the unowned database
    // answers which engine this is.
    const aiListenerPhases = yield* collectAiListenerPhases(app).pipe(
      Effect.provide(DatabaseUnownedLive)
    )

    // CSS phase
    const cssResult = yield* compileCSS(app)
    const cssSizeKB = Math.round(cssResult.css.length / 1024)
    const cssLabel = cssStartupLabel(cssResult, cssSizeKB)

    // NOTE: the AI compute NOTIFY listener is NOT started here any more. It is a
    // scoped layer on the domain runtime (`database/ai-compute-listener.ts`),
    // built a few lines below in `buildDomainRuntimeAndApp` and released by
    // `runtime.dispose()`. `collectAiListenerPhases` above still reports the
    // SQLite degradation, which is a config fact rather than a connection one.
    return {
      phases: [
        ...databasePhases,
        ...adminPhases,
        ...smtpPhases,
        ...aiProviderPhases,
        ...mcpClientPhases,
        ...hreflangPhases,
        ...signUpExposurePhases,
        ...storagePhases,
        ...telemetryPhases,
        ...aiListenerPhases,
      ],
      cssSizeKB,
      cssLabel,
    }
  })

/**
 * The operator console's sign-in address, or `undefined` when there is none
 * worth printing.
 *
 * Nothing on a Sovrium site links to `/_admin` — the console does not advertise
 * its own existence, and `/_admin` itself answers 404 rather than redirecting
 * to its sign-in page. The startup banner is therefore where the address is
 * PUBLISHED, and an operator who does not know to type it has no way to find
 * it.
 *
 * Two conditions, and the row is silent unless both hold:
 *
 * - **The console is served.** `adminMountsFor` already folds the `admin` key
 *   and the `SOVRIUM_ADMIN` kill switch together and answers with the mount or
 *   with nothing, so this reads the decision rather than re-deriving it — and
 *   the list is memoized per app, so asking here costs nothing (the route
 *   registration asked first, during `createHonoApp`).
 * - **The app declares `auth`.** The `admin` key says nothing about auth, so a
 *   console can be mounted with no way to sign into it. Printing its address
 *   then hands the operator a door with no key — the same silent-skip
 *   reasoning that keeps the `✓ Admin:` line off an auth-less banner.
 *
 * a CLI log output spec (both hold → the row, directly under the URL),
 * a CLI log output spec (console off), a CLI log output spec (no auth).
 */
export const adminConsoleLocator = (app: App, url: string): string | undefined => {
  if (!app.auth) return undefined
  const [mount] = adminMountsFor(app)
  if (!mount) return undefined
  return `${url}${mountHref(mount.basePath, LOGIN_RELATIVE_PATH)}`
}

/** The journal lines that follow the banner on a preview boot, once per start. */
const logPreviewNotices: Effect.Effect<void> = Effect.gen(function* () {
  // A token-gated preview says so, and never names the token ([internal ref] D2).
  const serverEnv = yield* ServerEnv
  if (serverEnv.previewToken !== undefined) logInfo(`[server] ${PREVIEW_BANNER_LINE}`)
  // A preview of draft languages says so, once per start.
  if (serverEnv.draftLanguagesServed) logInfo(`[server] ${DRAFT_LANGUAGES_BANNER_LINE}`)
})

/**
 * Render startup summary with version, phases, and server URL.
 *
 * When `bootstrapToken` is defined, `applyBootstrapTokenToSummary` prepends a
 * `⚠ No admin user …` warning phase and attaches a `BootstrapTokenBanner` so
 * the renderer emits a further `→` footer line with the plaintext. The
 * plaintext is shown EXACTLY ONCE and is never routed through the persistent
 * structured logger.
 */
const renderStartup = (params: {
  readonly app: App
  readonly phases: readonly StartupPhase[]
  readonly url: string
  readonly durationMs: number
  readonly bootstrapToken?: string
}): Effect.Effect<void, never> =>
  Effect.gen(function* () {
    const { app, phases, url, durationMs, bootstrapToken } = params
    const version = yield* getPackageVersion()
    const augmented = applyBootstrapTokenToSummary(phases, bootstrapToken)
    const adminConsoleUrl = adminConsoleLocator(app, url)
    yield* renderStartupSummary({
      app: { name: app.name, version: app.version, description: app.description },
      version,
      phases: augmented.phases,
      url,
      durationMs,
      ...(adminConsoleUrl ? { adminConsoleUrl } : {}),
      ...(augmented.bootstrapToken ? { bootstrapToken: augmented.bootstrapToken } : {}),
    })
    yield* logPreviewNotices
  })

/**
 * The end of a boot's banner, by who prints it. A `--watch` reload prints
 * nothing: reprinting the version header, the phase list and `Server ready in
 * …` on every save buries the one fact the operator is waiting for — that the
 * edit landed — and the `watch` loop prints a single summary line in its place.
 * A `deferBanner` boot (`sovrium dev`) prints the preview notices only and
 * hands the banner's facts back, for the caller's one document. Every other
 * boot prints the banner and hands nothing back.
 */
export const announceStartup = (
  config: Pick<ServerConfig, 'app' | 'reload' | 'deferBanner' | 'bootstrapToken'>,
  boot: {
    readonly phases: readonly StartupPhase[]
    readonly url: string
    readonly durationMs: number
  }
): Effect.Effect<StartupReport | undefined> => {
  const token = config.bootstrapToken === undefined ? {} : { bootstrapToken: config.bootstrapToken }
  if (config.reload === true) return Effect.undefined
  if (config.deferBanner === true) {
    return logPreviewNotices.pipe(
      Effect.as({ phases: boot.phases, durationMs: boot.durationMs, ...token })
    )
  }
  return renderStartup({ app: config.app, ...boot, ...token }).pipe(Effect.as(undefined))
}

/**
 * The parts of a banner a `deferBanner` boot handed back, for a caller that
 * lays them out in its own document (`sovrium dev`). The `✓ Admin: <email>` row
 * is left out: that caller prints the account on a row of its own.
 */
export const deferredStartupParts = (app: App, report: StartupReport): StartupSummaryParts => {
  const phases = report.phases.filter(
    (phase) => !(phase.type === 'success' && phase.label.startsWith(ADMIN_PHASE_PREFIX))
  )
  const augmented = applyBootstrapTokenToSummary(phases, report.bootstrapToken)
  return startupSummaryParts({
    app: { name: app.name, version: app.version, description: app.description },
    version: getSovriumVersionSync(),
    phases: augmented.phases,
    bootstrapToken: augmented.bootstrapToken,
  })
}

/** Combine infrastructure phases + the static-asset directory phase. */
export const collectAllPhases = (config: ServerConfig) =>
  Effect.gen(function* () {
    const r = yield* collectInfraPhases(config.app, config.databaseStartup)
    // effect-promise: total -- `collectPublicDirPhases` returns early without a `publicDir` and otherwise guards its single `stat` with `.catch(() => false)`.
    const pd = yield* Effect.promise(() => collectPublicDirPhases(config.publicDir))
    return { ...r, infraPhases: [...r.phases, ...pd] }
  })
