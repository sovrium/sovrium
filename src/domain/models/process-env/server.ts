/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { areDraftLanguagesServed, parsePagesPreviewEnv } from './pages-preview'
import { resolveIdleExitSeconds } from './server-lifecycle'
import { declaredMetricsToken } from './telemetry/metrics-endpoint'
import { declaredServerTimingMode, type ServerTimingMode } from './telemetry/server-timing'

/**
 * Server environment configuration.
 *
 * Env vars: PORT, BASE_URL
 */
export const ServerEnvSchema = Schema.Struct({
  port: Schema.optional(
    Schema.FiniteFromString.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(65_535)
      ),
      Schema.annotate({ description: 'Server port (PORT)', examples: [3000] })
    )
  ),
  baseUrl: Schema.optional(
    Schema.String.pipe(
      Schema.check(Schema.isPattern(/^https?:\/\/.+/)),
      Schema.annotate({
        description: 'Base URL of the application (BASE_URL)',
        examples: ['http://localhost:3000'],
      })
    )
  ),
})

/** A read-only `process.env`-shaped map. */
type EnvRecord = Readonly<Record<string, string | undefined>>

/** The port the server is asked for when `PORT` is unset or empty. */
const DEFAULT_PORT = '3000'

/**
 * `BASE_URL` as the operator declared it, without trailing slashes, or
 * `undefined` when it is unset or empty.
 *
 * The one rule every reader of `BASE_URL` shares: an empty value means "not
 * set" (an operator who writes `BASE_URL=` in a `.env` file declared nothing),
 * and a trailing slash is never part of the origin, so a caller appends a path
 * directly. Better Auth's `baseURL`, the passkey relying party, the server's
 * own origin, the loopback fallbacks and the canonical-host redirect all read
 * it through here.
 */
export const declaredBaseUrl = (env: EnvRecord): string | undefined => {
  const declared = env['BASE_URL']
  return declared === undefined || declared === '' ? undefined : declared.replace(/\/+$/, '')
}

/**
 * The origin a page's absolute links name: `BASE_URL`, else `SOVRIUM_BASE_URL`
 * (what `sovrium build` publishes under), as the operator wrote it, or
 * `undefined` when neither is set or both are empty. A caller trims the
 * trailing slash it does not want; unlike {@link declaredBaseUrl} this keeps
 * the value whole, as the canonical and hreflang links always read it.
 */
export const publishedBaseUrl = (env: EnvRecord): string | undefined =>
  env['BASE_URL'] || env['SOVRIUM_BASE_URL'] || undefined

/**
 * Whether `BASE_URL` names an address a client on the internet can reach: it is
 * set, parses as a URL, and its host is not loopback (`localhost`, `127.x.x.x`,
 * `::1`). A hosted AI client signs in against this address, so the MCP page asks
 * for it while this is false. The answer is a yes or no: the address itself is
 * already the instance's `origin`.
 */
export const declaresPublicBaseUrl = (env: EnvRecord): boolean => {
  const declared = declaredBaseUrl(env)?.trim()
  if (declared === undefined || declared === '' || !URL.canParse(declared)) return false
  return !isLoopbackHostname(new URL(declared).hostname)
}

/**
 * The origin this instance names before it has bound a socket:
 * {@link declaredBaseUrl}, else `http://localhost:${PORT}` (`3000` when `PORT`
 * is unset or empty).
 *
 * This is the address Better Auth is built with and the MCP resource identity
 * derives from, and the last fallback of the server's own origin. It is
 * deliberately NOT the bound origin: every Better Auth instance is built
 * before the listener binds, and the token audience and issuer an instance
 * mints must stay equal to the ones the MCP endpoint later expects, whenever
 * either is computed.
 */
export const preBindOrigin = (env: EnvRecord): string =>
  declaredBaseUrl(env) ?? `http://localhost:${env['PORT'] || DEFAULT_PORT}`

/**
 * `SOVRIUM_PREVIEW_TOKEN`, or `undefined` when it is unset or empty. A secret:
 * a caller compares it and never prints it.
 */
export const declaredPreviewToken = (env: EnvRecord): string | undefined => {
  const token = env['SOVRIUM_PREVIEW_TOKEN']
  return token === undefined || token === '' ? undefined : token
}

/**
 * The server's environment, read once at boot: the values a running server
 * consults over and over, decoded through the rules above so every consumer
 * reads the same answer.
 *
 * Holds the preview and metrics tokens, secrets: the record is never logged whole.
 */
export interface ServerEnvValues {
  /** {@link declaredBaseUrl}. */
  readonly baseUrl: string | undefined
  /** {@link preBindOrigin}. */
  readonly preBindOrigin: string
  /** `PORT` as written, or `undefined` when unset or empty. */
  readonly port: string | undefined
  /** {@link declaredPreviewToken}. */
  readonly previewToken: string | undefined
  /** `SOVRIUM_METRICS_TOKEN`, the scrape token, or `undefined` when the endpoint is off. */
  readonly metricsToken: string | undefined
  /** `SOVRIUM_SERVER_TIMING`: who sees the `Server-Timing` header of a page answer. */
  readonly serverTiming: ServerTimingMode
  /** `SOVRIUM_IDLE_EXIT_SECONDS`, or `undefined` (never exit, or a value the boot gate refuses). */
  readonly idleExitSeconds: number | undefined
  /** `PAGES_PREVIEW_DRAFT_LANGUAGES=true`: pages' draft languages are served, for a preview. */
  readonly draftLanguagesServed: boolean
}

/** Decode {@link ServerEnvValues} from an environment snapshot. Never throws. */
export const parseServerEnv = (env: EnvRecord): ServerEnvValues => ({
  baseUrl: declaredBaseUrl(env),
  preBindOrigin: preBindOrigin(env),
  port: env['PORT'] === '' ? undefined : env['PORT'],
  previewToken: declaredPreviewToken(env),
  metricsToken: declaredMetricsToken(env),
  serverTiming: declaredServerTimingMode(env),
  idleExitSeconds: resolveIdleExitSeconds(env),
  draftLanguagesServed: areDraftLanguagesServed(parsePagesPreviewEnv(env)),
})
