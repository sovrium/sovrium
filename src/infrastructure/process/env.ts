/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isBehindDeclaredProxy } from '@/domain/kernel/url/request-base-url'
import { isLocalDevDefault } from '@/domain/models/process-env/dev-mode'
import { parseEcoFormAnalytics } from '@/domain/models/process-env/eco/eco-form-analytics'
import { isOutgoingEmailConfigured } from '@/domain/models/process-env/email-transport'
import { isDebugLevel, parseLoggingConfig } from '@/domain/models/process-env/logging'
import { resolveTrustedProxyHops } from '@/domain/models/process-env/proxy'
import { resolveListenUnix } from '@/domain/models/process-env/server-lifecycle'
import { weakAuthSecretReason } from '@/infrastructure/auth/auth-secret'
import {
  isInsecureOptOut,
  isLoopbackHost,
  resolveBindHostname,
  resolveCanonicalHost,
} from '@/infrastructure/process/security-posture'
import type { StartupPhase } from '@/infrastructure/logging/startup-summary'

/**
 * Read NODE_ENV at runtime without being statically replaced by Bun.build's
 * `define` option. The build script sets `define['process.env.NODE_ENV']` to
 * force the production JSX transform, but runtime environment detection must
 * remain dynamic so the npm package respects the deployer's NODE_ENV.
 */
const env = process.env as Record<string, string | undefined>

export const getNodeEnv = (): string | undefined => env['NODE_ENV']
export const isProduction = (): boolean => getNodeEnv() === 'production'

/**
 * Whether outgoing email can leave this process: `SMTP_HOST` is set for the
 * default SMTP transport, or `EMAIL_PROVIDER` names an HTTP transport whose
 * credentials are all present.
 *
 * The thin infra accessor over the `env/email` model, and the shape every other
 * predicate in this file already has. It lives here rather than in
 * `infrastructure/email/email-config.ts`, where it stood until W5b, because its
 * readers include an HTTP route: the mounted-app guard that hides a mail-gated
 * public path. Importing it from the email area would have dragged `sendEmail`
 * and a live nodemailer transport into a route's import graph to answer a
 * question about an environment variable — the same shape the upsert merge
 * lookup once had through a `layers/` re-export, before it became a port: an
 * area-level allowance cannot tell a pure helper from a live one.
 */
export const isEmailConfigured = (): boolean => isOutgoingEmailConfigured(env)

/**
 * Whether debug-level logging is active for this process.
 *
 * Thin infra accessor over the `env/logging` model — the single source of truth
 * read by the unified observability runtime (`observability-runtime.ts`) to set
 * its `minimumLogLevel`, gating the stdout logger and the OTLP tee together so
 * the two can never drift: debug lines print and export together, or neither.
 */
export const isDebugEnabled = (): boolean => isDebugLevel(parseLoggingConfig(process.env))

/**
 * Whether the in-process render caches (compiled CSS, the page-output cache, the
 * island and client bundles) are bypassed, so a source or config edit shows on
 * the next request without a restart.
 *
 * Honours ONLY the explicit `SOVRIUM_DEV_NO_CACHE=1` opt-in — an operator dev
 * concern, an env var and never app schema. `NODE_ENV` is not a cache switch:
 * `NODE_ENV=development` is also what test servers and the capture harnesses
 * run under, and treating it as "no cache" rebuilt the island bundle on every
 * island page request they made. Plain `sovrium start --watch` needs no bypass
 * either: the CSS and page cache keys carry the config checksum, and a reload
 * clears them.
 *
 * The page-output cache reads this too, ANDed with its own `ECO_PAGE_CACHE`
 * toggle, so a development `NODE_ENV` never overrides an explicit
 * `ECO_PAGE_CACHE=on`.
 */
export const isDevCacheDisabled = (): boolean => env['SOVRIUM_DEV_NO_CACHE'] === '1'

/**
 * Whether the dev live-reload affordance (the `/__sovrium_dev/reload` SSE route
 * and the `<script src="/assets/dev-reload.js">` injected into page HTML) should
 * be active for this server.
 *
 * The live-reload script is a *local development* convenience — it auto-reloads
 * the browser after a `sovrium start --watch` restart. It must be present when a
 * developer runs the CLI locally (NODE_ENV unset) and ABSENT in production
 * (NODE_ENV=production).
 *
 * Crucially it must ALSO be absent when `NODE_ENV=development` is set
 * explicitly: the E2E in-process test server sets `NODE_ENV=development` purely
 * to skip the production CSS check, NOT to
 * request a live-reload session. An empty page served by such a test server must
 * emit zero `<script src>` tags. The genuine local-dev
 * default — and the CLI dev-experience specs — leave NODE_ENV unset, so gating
 * on "NODE_ENV is unset/empty" cleanly separates the two non-production modes.
 */
export const isLiveReloadEligible = (): boolean => isLocalDevDefault(getNodeEnv())

/**
 * Whether form-submission analytics events should be written to
 * `system.analytics_events`. Per the locked [internal ref] scope, defaults to ON
 * (frugal-by-default — eco posture is opt-OUT). Operators can opt-out
 * with `ECO_FORM_ANALYTICS=off` for an ultra-frugal posture. Per-form
 * `analytics.enabled: false` is a separate, finer-grained gate
 * evaluated alongside this env-var.
 *
 * Delegates to the domain parser so the lever has exactly ONE reader. It was
 * previously decided inline here, which put it out of reach of every consumer
 * that resolves eco levers from the domain — including the footprint
 * dashboard's `levers` panel, which must report all eight levers or none.
 */
export const isFormAnalyticsEnabled = (): boolean => parseEcoFormAnalytics(env) === 'on'

/**
 * Collect the optional insecure-posture security warning as a structured
 * startup phase ("silent on a safe posture, loud when explicitly relaxed on a
 * public deployment").
 *
 * Security-sensitive defaults — CSRF enforcement and secure cookies (see
 * `src/infrastructure/auth/better-auth/auth.ts`) — are gated on TRANSPORT
 * POSTURE, not `NODE_ENV` (see `security-posture.ts`). They are secure by
 * default on a non-loopback canonical origin, and relaxed on loopback OR when
 * the operator sets the master `SOVRIUM_ALLOW_INSECURE` opt-out.
 *
 * The warning keys on the CANONICAL origin — `BASE_URL` when declared, else the
 * bind — and not on the socket. Behind a reverse proxy the socket binds
 * loopback while browsers reach an https origin; keying on the socket hid the
 * relaxed posture exactly where a forgotten flag does the most harm.
 *
 * Behaviour:
 *   - Loopback canonical origin, with or without the opt-out → `undefined`.
 *     Local DX stays clean.
 *   - Non-loopback origin WITHOUT the opt-out → secure, nothing to warn about.
 *   - Non-loopback origin WITH the opt-out → a structured `⚠` StartupPhase
 *     (never a raw pre-banner `console.warn`). Its label never names
 *     `BASE_URL`: that is {@link collectPublicOriginWarning}'s line.
 *
 * @param bindHost - the host the socket bound (server.ts passes it).
 */
export const collectInsecureEnvWarning = (bindHost?: string): StartupPhase | undefined => {
  if (!isInsecureOptOut() || isLoopbackHost(resolveBindHostname(bindHost))) return undefined
  return {
    label:
      'SOVRIUM_ALLOW_INSECURE is set on a publicly-reachable deployment — CSRF protection and secure cookies are DISABLED',
    type: 'warning' as const,
  }
}

/**
 * Warn when the server binds a reachable interface but the public origin is
 * not declared: `BASE_URL` unset, or naming a loopback origin.
 *
 * Unset, links the server mints (password resets, invitations, short links)
 * fall back to the socket address. Loopback — typically a local example copied
 * into a container — keeps CSRF checks and `Secure` cookies relaxed on a server
 * the network can reach, because the posture follows the declared origin. One
 * line naming `BASE_URL` and the bind, never `SOVRIUM_ALLOW_INSECURE`; silent
 * on a loopback bind, the local default.
 */
export const collectPublicOriginWarning = (bindHost?: string): StartupPhase | undefined => {
  if (bindHost === undefined || isLoopbackHost(bindHost)) return undefined
  const canonicalHost = resolveCanonicalHost()
  if (canonicalHost !== undefined && !isLoopbackHost(canonicalHost)) return undefined
  const label =
    canonicalHost === undefined
      ? `BASE_URL is not set while the server binds ${bindHost} — links it mints fall back to the socket address; set BASE_URL to the public origin`
      : `BASE_URL names a loopback origin (${env['BASE_URL'] ?? ''}) while the server binds ${bindHost} — CSRF checks and Secure cookies stay relaxed on a reachable interface; set BASE_URL to the public origin`
  return { label, type: 'warning' as const }
}

/**
 * Warn when a reverse proxy is declared (`TRUSTED_PROXY_HOPS` >= 1) in front
 * of a loopback socket while `BASE_URL` is unset or loopback: the server is
 * published, so its posture is strict (CSRF checks, `Secure` cookies), yet the
 * links it mints name the socket address. One line naming both variables;
 * silent without a proxy, so a plain local boot stays clean. A reachable bind
 * is {@link collectPublicOriginWarning}'s line instead.
 */
export const collectProxiedLoopbackWarning = (bindHost?: string): StartupPhase | undefined => {
  if (!isBehindDeclaredProxy(resolveTrustedProxyHops(env))) return undefined
  // A socket boot has its own line ({@link collectUnixSocketOriginWarning}).
  if (resolveListenUnix(env) !== undefined) return undefined
  if (bindHost !== undefined && !isLoopbackHost(bindHost)) return undefined
  const canonicalHost = resolveCanonicalHost()
  if (canonicalHost !== undefined && !isLoopbackHost(canonicalHost)) return undefined
  return {
    label:
      'TRUSTED_PROXY_HOPS declares a reverse proxy while BASE_URL is unset or loopback — cookies are Secure and cross-site requests are refused, but links are minted for the socket address; set BASE_URL to the public origin, served over HTTPS',
    type: 'warning' as const,
  }
}

/**
 * Warn when the server serves on a Unix socket (`SOVRIUM_LISTEN_UNIX`) while
 * `BASE_URL` is unset or loopback: a socket has no host anyone reaches, so the
 * links it mints (invitations, password resets, short links) name
 * `http://localhost`. One line, whether or not a proxy is declared.
 */
export const collectUnixSocketOriginWarning = (): StartupPhase | undefined => {
  if (resolveListenUnix(env) === undefined) return undefined
  const canonicalHost = resolveCanonicalHost()
  if (canonicalHost !== undefined && !isLoopbackHost(canonicalHost)) return undefined
  return {
    label:
      'BASE_URL is unset or loopback while the server listens on a Unix socket — links it mints name http://localhost; set BASE_URL to the public origin',
    type: 'warning' as const,
  }
}

/**
 * Warn when `BASE_URL` is a public `https` origin and no reverse proxy is
 * declared. Sovrium does not terminate TLS, so something in front of it does;
 * with `TRUSTED_PROXY_HOPS` unset the client address is read off the socket,
 * which is that proxy for every visitor alike — one rate-limit bucket for all.
 */
export const collectUndeclaredProxyWarning = (): StartupPhase | undefined => {
  const baseUrl = env['BASE_URL']
  const canonicalHost = resolveCanonicalHost()
  if (canonicalHost === undefined || isLoopbackHost(canonicalHost)) return undefined
  if (
    !baseUrl?.trim().toLowerCase().startsWith('https:') ||
    isBehindDeclaredProxy(resolveTrustedProxyHops(env))
  ) {
    return undefined
  }
  return {
    label:
      'BASE_URL is https but TRUSTED_PROXY_HOPS is not set — every visitor arrives from the address of the proxy in front of the server, so every visitor shares one rate-limit address; set TRUSTED_PROXY_HOPS to the number of proxies in front of it',
    type: 'warning' as const,
  }
}

/**
 * Warn when the operator's `AUTH_SECRET` is weak (shorter than 32 characters,
 * or a placeholder published in examples): one line naming the variable, why,
 * the command that generates a strong one and the release that refuses it.
 * Never the value. Unset is never weak: the derived secret is strong.
 */
export const collectWeakAuthSecretWarning = (): StartupPhase | undefined => {
  const reason = weakAuthSecretReason(env['AUTH_SECRET'])
  if (reason === undefined) return undefined
  return {
    label: `AUTH_SECRET is weak: ${reason}. Generate a strong one with \`sovrium secret generate auth\` (replacing it signs everyone out); from 0.52.0 a weak AUTH_SECRET is refused at start`,
    type: 'warning' as const,
  }
}

/** Every posture `⚠` phase for `bindHost`, in banner order; empty on a safe posture. */
export const collectPostureWarnings = (bindHost?: string): readonly StartupPhase[] =>
  [
    collectInsecureEnvWarning(bindHost),
    collectPublicOriginWarning(bindHost),
    collectProxiedLoopbackWarning(bindHost),
    collectUnixSocketOriginWarning(),
    collectUndeclaredProxyWarning(),
    collectWeakAuthSecretWarning(),
  ].filter((phase): phase is StartupPhase => phase !== undefined)
