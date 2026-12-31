/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { InvalidEnvVarError } from '@/application/errors/invalid-env-var-error'
import { InvalidOperatorTimezoneError } from '@/application/errors/invalid-operator-timezone-error'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { validateRequiredEnvVars } from '@/application/use-cases/config/validate-required-env-vars'
import { countDatabaseListeners } from '@/domain/models/app/app-database-listeners-service'
import { emailDomainAllowed } from '@/domain/models/app/auth/allowed-email-domains-service'
import { rejectsBreachedPasswords } from '@/domain/models/app/auth/breached-password-service'
import { declaresPhoneRoad, phoneStrategyOf } from '@/domain/models/app/auth/phone-sign-in-service'
import { readPasswordLengthRefusal } from '@/domain/models/app/auth/read-password-grant-service'
import { scimTokenRefusal } from '@/domain/models/app/auth/scim-service'
import { browserHoldRefusals } from '@/domain/models/app/automations/actions/browser/browser-run-validation'
import { hostActionsBootRefusal } from '@/domain/models/app/automations/actions/instance/host-actions-gate-validation'
import { buildEnvLookup, resolveSecretInString } from '@/domain/models/app/env-reference-service'
import { describeOpenForms } from '@/domain/models/app/forms/forms-audience-validation'
import { viewFeedKeyRefusal } from '@/domain/models/app/tables/views/feed-service'
import {
  AGENT_EMBED_VARIABLE,
  parseAgentEmbedOrigins,
} from '@/domain/models/process-env/agent-embed'
import {
  parseSovriumAiSummaryMaxChars,
  parseSovriumAiSummaryMaxRows,
} from '@/domain/models/process-env/ai/ai-summary-limits'
import { parseApiIpRateLimit } from '@/domain/models/process-env/api-ip-rate-limit'
import {
  parseSovriumAutomationApprovalEmailsPerHour,
  parseSovriumAutomationMaxRunSteps,
  parseSovriumAutomationMaxStepOutputBytes,
} from '@/domain/models/process-env/automation-run-ceilings'
import { parseSovriumAutomationMaxTransferBytes } from '@/domain/models/process-env/automation-transfer-bytes'
import {
  parseSovriumAutomationMaxUndoBytes,
  parseSovriumAutomationMaxUndoWrites,
} from '@/domain/models/process-env/automation-undo-bounds'
import {
  parseSovriumAutomationDefaultTimeoutMs,
  parseSovriumAutomationHeldRunDays,
  parseSovriumAutomationRunRetentionDays,
} from '@/domain/models/process-env/automations'
import { breachedPasswordsEnvRefusal } from '@/domain/models/process-env/breached-passwords'
import { browserBootRefusal, parseBrowserEnv } from '@/domain/models/process-env/browser'
import { parseCodeReadModelConcurrency } from '@/domain/models/process-env/code-read-model-concurrency'
import { computerEnvRefusal } from '@/domain/models/process-env/computer'
import { CORS_ORIGINS_VARIABLE, parseCorsOrigins } from '@/domain/models/process-env/cors'
import {
  describeDatabaseConnectionRefusal,
  planDatabaseConnections,
} from '@/domain/models/process-env/database/database-connection-plan'
import {
  parseDatabaseDialectConfig,
  resolveDatabasePoolMax,
} from '@/domain/models/process-env/database/database-dialect'
import {
  parseDatabaseReplicaSettings,
  replicaDialectRefusal,
} from '@/domain/models/process-env/database/database-replica-settings'
import { sqliteReadersRefusal } from '@/domain/models/process-env/database/sqlite-readers'
import { parseDevelopmentSeams } from '@/domain/models/process-env/dev-retry-delay'
import { parseEmailTransport } from '@/domain/models/process-env/email-transport'
import { formsAudienceRefusal } from '@/domain/models/process-env/forms-audience'
import {
  parseSovriumBundlePublicKeys,
  parseSovriumHostActions,
} from '@/domain/models/process-env/host-actions'
import { parseInboundEmailBounds } from '@/domain/models/process-env/inbound-email'
import { parseSovriumInstanceHealthTimeoutMs } from '@/domain/models/process-env/instance-health'
import {
  parseSovriumAutomationAutopause,
  parseSovriumNotifyAutomations,
  parseSovriumNotifyDigest,
  parseSovriumNotifyDigestCron,
  parseSovriumNotifyTo,
} from '@/domain/models/process-env/notifications'
import { parseOrganizationsPerPerson } from '@/domain/models/process-env/organizations-per-person'
import { parsePeoplePerOrganization } from '@/domain/models/process-env/people-per-organization'
import {
  FORM_EMBED_VARIABLE,
  parseFormEmbedOrigins,
  parseFrameAncestors,
  previewTokenRefusal,
} from '@/domain/models/process-env/preview'
import { parseTrustedClientIpHeader } from '@/domain/models/process-env/proxy'
import { parseRateLimitWindowSeconds } from '@/domain/models/process-env/rate-limit-window'
import { parseRecordsRateLimits } from '@/domain/models/process-env/records-rate-limits'
import { parseRendererEnv } from '@/domain/models/process-env/renderer'
import { parseRequestAdmissionBounds } from '@/domain/models/process-env/request-admission'
import { parseSovriumSearchUrl } from '@/domain/models/process-env/search-service'
import { parseSecretStore } from '@/domain/models/process-env/secret-store'
import {
  parseSovriumBindHost,
  parseSovriumIdleExitSeconds,
  parseSovriumRequestIdleTimeoutSeconds,
  parseSovriumListenUnix,
  parseSovriumLogFormat,
  parseSovriumStrictPort,
} from '@/domain/models/process-env/server-lifecycle'
import {
  missingOtpSecretRefusal,
  parseSignatureEnv,
  signatureEnvRefusal as sealEnvRefusal,
} from '@/domain/models/process-env/signatures'
import {
  parseSmsAllowedCountryCodes,
  parseSmsGateway,
  parseSovriumAuthSmsPerHour,
  parseSovriumAutomationSmsPerHour,
  smsGatewayRequiredRefusal,
} from '@/domain/models/process-env/sms-gateway'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import { parseVideoRoomUrl } from '@/domain/models/process-env/video-room'
import {
  parseSovriumEmailExportMaxBytes,
  parseSovriumFeedMaxRows,
} from '@/domain/models/process-env/view-exports'
import type { MissingRequiredEnvVarError } from '@/application/errors/missing-required-env-var-error'
import type { App } from '@/domain/models/app'

/**
 * A boot gate from a check that names its refusal: `undefined` lets the boot
 * through, a sentence refuses it. A parser that throws inside `check` refuses
 * the boot the same way, with its own message.
 *
 * The refusal travels as an `Error` cause, the shape every parser's refusal
 * already has, so the boot prints the same sentence whichever road it took.
 */
const refuseWhen = (check: () => string | undefined): Effect.Effect<void, InvalidEnvVarError> =>
  Effect.try({ try: check, catch: (error) => new InvalidEnvVarError(error) }).pipe(
    Effect.flatMap((refusal) =>
      refusal === undefined ? Effect.void : Effect.fail(new InvalidEnvVarError(new Error(refusal)))
    )
  )

/**
 * `DATABASE_POOL_MAX` is the instance's whole PostgreSQL footprint: a value that
 * cannot leave the request pool one connection, after the maintenance slot, the AI
 * listeners and one per read replica, stops the boot. SQLite refuses replicas (naming
 * `DATABASE_URL`) and a wrong `DATABASE_SQLITE_READERS`; a refused replica URL is named
 * by its position, never itself. Also run by the composition root BEFORE it builds
 * the service layers, so a refused boot opens no connection at all.
 */
export const refuseUndersizedDatabaseBudget = (
  validatedApp: App
): Effect.Effect<void, InvalidEnvVarError> =>
  ProcessEnv.pipe(
    Effect.flatMap((env) =>
      refuseWhen(() => {
        const { dialect } = parseDatabaseDialectConfig(env)
        const onSqlite = replicaDialectRefusal(dialect, env) ?? sqliteReadersRefusal(env)
        if (dialect !== 'postgres') return onSqlite
        const replicas = parseDatabaseReplicaSettings(env)
        if (!replicas.ok) return replicas.message
        const planned = planDatabaseConnections({
          poolMax: resolveDatabasePoolMax(env),
          listeners: countDatabaseListeners(validatedApp),
          replicas: replicas.settings.replicaUrls.length,
        })
        return planned.ok ? undefined : describeDatabaseConnectionRefusal(planned.refusal)
      })
    ),
    Effect.withSpan('server.refuse-undersized-database-budget')
  )

/**
 * Why the `BROWSER_*` configuration refuses the boot (ADR-043 D1, D2), or
 * `undefined`: an invalid value, a conflict with the document renderer's one
 * Chrome, WebKit outside the desktop app, or a `confirm` that would hold the
 * browser longer than `BROWSER_HOLD_MAX_MS`.
 */
const browserRefusal = (
  validatedApp: App,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const parsed = parseBrowserEnv(env)
  if (!parsed.ok) return parsed.error
  const renderer = parseRendererEnv(env)
  const conflict = browserBootRefusal({
    config: parsed.config,
    renderer: renderer.ok ? renderer.config : undefined,
    platform: process.platform,
  })
  return conflict ?? browserHoldRefusals(validatedApp, parsed.config.holdMaxMs)[0]
}

/**
 * The framing list, the form- and agent-embedding lists, the cross-origin list and the preview
 * token (ADR-051): a malformed origin, a blank list or a short token refuses the start with the
 * sentence the manual quotes. An empty token is unset, like every other
 * `SOVRIUM_*` variable; the token's refusal never carries the value or its
 * length.
 */
const refusePreviewMisconfiguration = (
  env: Readonly<Record<string, string | undefined>>
): Effect.Effect<void, InvalidEnvVarError> =>
  refuseWhen(() => {
    const lists = [
      parseFrameAncestors(env['SOVRIUM_FRAME_ANCESTORS']),
      parseFormEmbedOrigins(env[FORM_EMBED_VARIABLE]),
      parseCorsOrigins(env[CORS_ORIGINS_VARIABLE]),
      parseAgentEmbedOrigins(env[AGENT_EMBED_VARIABLE]),
    ]
    const refused = lists.find((list) => list._tag === 'Refused')
    const token = env['SOVRIUM_PREVIEW_TOKEN']
    return refused?._tag === 'Refused'
      ? refused.message
      : previewTokenRefusal(token === '' ? undefined : token)
  })

/**
 * The refusal of a bootstrap administrator (`AUTH_ADMIN_EMAIL`) whose address
 * is outside `auth.allowedEmailDomains`. The bootstrap account counts as
 * proved (the operator wrote its address), and a list it is outside would
 * leave the instance with an administrator who can never sign in.
 */
const bootstrapAdminOutsideList = (
  validatedApp: App,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const email = env['AUTH_ADMIN_EMAIL']
  if (email === undefined || email === '' || emailDomainAllowed(validatedApp.auth, email)) {
    return undefined
  }
  const domain = email.slice(email.lastIndexOf('@') + 1)
  return `AUTH_ADMIN_EMAIL names an address of "${domain}", which auth.allowedEmailDomains does not list, so the bootstrap administrator could never sign in. Add "${domain}" to allowedEmailDomains, or bootstrap an administrator of a listed domain.`
}

/** {@link scimTokenRefusal} for the app's declared `auth.scim`, read from `env`. */
const scimTokenRefusalOf = (
  validatedApp: App,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const token = validatedApp.auth?.scim?.token
  if (token === undefined) return undefined
  return scimTokenRefusal(
    token,
    resolveSecretInString(token, buildEnvLookup(validatedApp.env, env))
  )
}

/**
 * Why the `SIGNATURE_*` variables refuse the boot, or `undefined`: an invalid
 * value, a seal key without its chain (or the reverse), or a flow declaring
 * `verify` with no code secret to derive its codes from.
 */
const signatureEnvRefusal = (
  validatedApp: App,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const parsed = parseSignatureEnv(env)
  if (!parsed.ok) return parsed.error
  // A seal key the seal cannot sign with, or a chain that is not its own.
  const seal = sealEnvRefusal(env)
  if (seal !== undefined) return seal
  const verifying = (validatedApp.signatures ?? [])
    .filter((flow) => flow.verify !== undefined)
    .map((flow) => flow.name)
  return missingOtpSecretRefusal(parsed.config, verifying)
}

/** The phone strategy or the texted second factor without the gateway it texts through. */
const phoneGatewayRefusal = (
  validatedApp: App,
  env: Readonly<Record<string, string | undefined>>
): string | undefined =>
  declaresPhoneRoad(validatedApp)
    ? smsGatewayRequiredRefusal(
        env,
        phoneStrategyOf(validatedApp) === undefined ? 'auth.twoFactor.phone' : 'The phone strategy'
      )
    : undefined

/** Operator variables whose parser throws, read once at boot: the first bad one refuses it. */
const parseOperatorEnvVars = (env: ProcessEnvShape): Effect.Effect<void, InvalidEnvVarError> =>
  Effect.try({
    try: () => [
      parseSovriumNotifyAutomations(env),
      parseSovriumNotifyTo(env),
      parseSovriumAutomationAutopause(env),
      parseSovriumNotifyDigest(env),
      parseSovriumNotifyDigestCron(env),
      parseSovriumAutomationDefaultTimeoutMs(env),
      parseSovriumAutomationRunRetentionDays(env),
      parseSovriumAutomationHeldRunDays(env),
      parseSovriumAutomationMaxRunSteps(env),
      parseSovriumAutomationMaxStepOutputBytes(env),
      parseCodeReadModelConcurrency(env),
      parseRequestAdmissionBounds(env),
      parseSovriumAutomationMaxUndoWrites(env),
      parseSovriumAutomationMaxUndoBytes(env),
      parseSovriumAutomationMaxTransferBytes(env),
      parseSovriumAutomationApprovalEmailsPerHour(env),
      parseInboundEmailBounds(env),
      parseSovriumInstanceHealthTimeoutMs(env),
      parseApiIpRateLimit(env),
      parseOrganizationsPerPerson(env),
      parsePeoplePerOrganization(env),
      parseRateLimitWindowSeconds(env),
      parseTrustedClientIpHeader(env),
      parseRecordsRateLimits(env),
      parseDevelopmentSeams(env),
      parseEmailTransport(env),
      parseSovriumBundlePublicKeys(env),
      parseSovriumStrictPort(env),
      parseSovriumBindHost(env),
      parseSovriumListenUnix(env),
      parseSovriumIdleExitSeconds(env),
      parseSovriumRequestIdleTimeoutSeconds(env),
      parseSovriumLogFormat(env),
      parseSovriumSearchUrl(env),
      parseSmsGateway(env),
      parseSovriumAutomationSmsPerHour(env),
      parseSovriumAuthSmsPerHour(env),
      parseSmsAllowedCountryCodes(env),
      parseVideoRoomUrl(env),
      parseSovriumFeedMaxRows(env),
      parseSovriumEmailExportMaxBytes(env),
      parseSovriumAiSummaryMaxRows(env),
      parseSovriumAiSummaryMaxChars(env),
      parseSecretStore(env),
    ],
    catch: (error) => new InvalidEnvVarError(error),
  }).pipe(Effect.asVoid)

/** What {@link validateBootEnvironment} refuses a boot with. */
export type BootEnvironmentError =
  MissingRequiredEnvVarError | InvalidOperatorTimezoneError | InvalidEnvVarError

/**
 * The boot-time environment gates that need nothing but the environment and the
 * decoded config: every `required` app env var is present, and the operator
 * timezone names a real zone.
 *
 * The timezone gate is here because every boundary re-reads `SOVRIUM_TIMEZONE`
 * (cron registration, formatters, retention sweeps): an unknown zone must stop
 * the boot before the port binds, naming the variable and the value, rather
 * than surface later inside a scheduler or a response.
 *
 * So are the other operator variables (`parseOperatorEnvVars`): a mistyped
 * kill switch, timeout, ceiling or transport key would otherwise be discovered
 * only when an alert failed to arrive, a run was stopped or users were refused.
 */
export const validateBootEnvironment = (
  validatedApp: App
): Effect.Effect<void, BootEnvironmentError> =>
  ProcessEnv.pipe(
    Effect.flatMap((env) =>
      validateRequiredEnvVars(validatedApp.env).pipe(
        Effect.andThen(
          Effect.try({
            try: () => parseSovriumTimezone(env),
            catch: (error) => new InvalidOperatorTimezoneError(error),
          })
        ),
        Effect.andThen(parseOperatorEnvVars(env)),
        // The `instance/*` operator gate, boot half: an instance step without the
        // switch, or code with it, refuses before the port binds.
        Effect.andThen(
          refuseWhen(() => hostActionsBootRefusal(validatedApp, parseSovriumHostActions(env)))
        ),
        // The computer family's switch and cap; the browser's conflicts with the renderer and holds.
        Effect.andThen(
          refuseWhen(() => computerEnvRefusal(env) ?? browserRefusal(validatedApp, env))
        ),
        Effect.andThen(refusePreviewMisconfiguration(env)),
        // A view feed's key short enough to guess stops the start, naming its variable.
        Effect.andThen(refuseWhen(() => viewFeedKeyRefusal(validatedApp, env))),
        // A table password too short to keep a whole table stops the start and a reload.
        Effect.andThen(refuseWhen(() => readPasswordLengthRefusal(validatedApp, env))),
        // A SCIM token short enough to guess stops the start.
        Effect.andThen(refuseWhen(() => scimTokenRefusalOf(validatedApp, env))),
        // A bootstrap administrator outside `allowedEmailDomains` could never sign in.
        Effect.andThen(refuseWhen(() => bootstrapAdminOutsideList(validatedApp, env))),
        // The operator's forms audience: a form everyone may answer, under `signed-in`, stops the start.
        Effect.andThen(
          refuseWhen(() => formsAudienceRefusal(env, describeOpenForms(validatedApp.forms)))
        ),
        // A breach check with no list named, or a range service off this machine over http, stops the start.
        Effect.andThen(
          refuseWhen(() =>
            breachedPasswordsEnvRefusal(rejectsBreachedPasswords(validatedApp.auth), env)
          )
        ),
        // A phone sign-in or texted second factor with no gateway or no calling codes stops the start.
        Effect.andThen(refuseWhen(() => phoneGatewayRefusal(validatedApp, env))),
        // A signing seal half set or unusable, or a verifying flow with no code secret, stops the start.
        Effect.andThen(refuseWhen(() => signatureEnvRefusal(validatedApp, env))),
        Effect.andThen(refuseUndersizedDatabaseBudget(validatedApp)),
        Effect.asVoid
      )
    ),
    Effect.withSpan('server.validate-boot-environment')
  )
