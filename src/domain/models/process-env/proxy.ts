/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Option, Schema } from 'effect'
import { blankToUndefined } from '@/domain/kernel/config-parsing/blank-text'

/**
 * Trusted-proxy environment configuration.
 *
 * How many reverse proxies sit between the internet and this process. It is a
 * deployment fact only the operator knows, so it lives in an env var and never
 * in `app.*` schema (the env-configured AI provider rule: operator concerns are env, app intent is schema).
 *
 * This number is the sole reason the app may believe a forwarding header.
 * Proxies **append** to `X-Forwarded-For`, so a value the client supplied
 * survives as the FIRST entry of the chain — trusting the left of that list
 * lets any caller pick their own rate-limit bucket. The count says how many
 * entries at the RIGHT of the chain were written by infrastructure we control,
 * which is the only part an attacker cannot forge.
 *
 * Default `0` — no proxy trusted, no forwarding header believed, keying falls
 * to the transport peer. The default is deliberately the safe one because the
 * zero-config binary is the primary distribution channel and is the deployment
 * least likely to have an operator who has read this page.
 *
 * | Deployment                       | Value |
 * | -------------------------------- | ----- |
 * | `sovrium` bound directly to a port | `0`   |
 * | Behind Caddy / nginx / Scalingo   | `1`   |
 * | Cloudflare in front of Caddy      | `2`   |
 *
 * Setting this HIGHER than the real number of proxies re-opens the bypass: the
 * resolver would reach past infrastructure-written entries into caller-supplied
 * ones. Setting it LOWER is safe but collapses every client into one bucket.
 *
 * Env var: TRUSTED_PROXY_HOPS
 */
export const TrustedProxyEnvSchema = Schema.Struct({
  hops: Schema.optional(
    Schema.FiniteFromString.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(10)
      ),
      Schema.annotate({
        description:
          'Number of trusted reverse proxies in front of the app (TRUSTED_PROXY_HOPS). Default: 0 (trust no forwarding header).',
        examples: [0, 1, 2],
      })
    )
  ),
})

/**
 * Trust nothing forwarded unless the operator says otherwise.
 */
export const TRUSTED_PROXY_HOPS_DEFAULT = 0

/**
 * Decode `TRUSTED_PROXY_HOPS` into a hop count, applying the default when the
 * operator has not set it.
 *
 * Throws on a present-but-invalid value (non-integer, negative, above 10) so a
 * typo surfaces as a startup failure rather than silently degrading to `0` —
 * a silent `0` on a genuinely proxied deployment would collapse every client
 * into a single rate-limit bucket, which reads as an outage with no cause.
 */
export const parseTrustedProxyHops = (
  env: Readonly<Record<string, string | undefined>>
): number => {
  const decoded = Schema.decodeSync(TrustedProxyEnvSchema)({
    hops: env.TRUSTED_PROXY_HOPS,
  })
  return decoded.hops ?? TRUSTED_PROXY_HOPS_DEFAULT
}

/**
 * Typed decoder for {@link TrustedProxyEnvSchema}, built once at module load.
 */
const decodeTrustedProxyEnvOption = Schema.decodeOption(TrustedProxyEnvSchema)

/**
 * The hop count every trust decision uses at request time: the declared value,
 * or {@link TRUSTED_PROXY_HOPS_DEFAULT} when the variable is unset OR invalid
 * (non-integer, negative, above 10).
 *
 * Degrading to `0` rather than throwing is the request-time half of the
 * contract: refusing to serve is a worse outcome than trusting no forwarding
 * header, and `0` is the failure mode that believes nothing. The client-IP
 * resolver, the page tier's session binding and the printed-origin resolver all
 * decide through this one function, so they cannot disagree about whether a
 * proxy was declared.
 */
export const resolveTrustedProxyHops = (
  env: Readonly<Record<string, string | undefined>>
): number =>
  Option.match(decodeTrustedProxyEnvOption({ hops: env.TRUSTED_PROXY_HOPS }), {
    onNone: () => TRUSTED_PROXY_HOPS_DEFAULT,
    onSome: (decoded) => decoded.hops ?? TRUSTED_PROXY_HOPS_DEFAULT,
  })

/** The variable naming the one header a declared proxy writes the client's address into. */
export const TRUSTED_CLIENT_IP_HEADER_VAR = 'TRUSTED_CLIENT_IP_HEADER'

/** An HTTP field name (RFC 9110 token characters), 1 to 64 of them. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/

/**
 * `TRUSTED_CLIENT_IP_HEADER`: the one header a declared proxy writes the
 * client's address into (`CF-Connecting-IP`, `X-Real-IP`, `Fly-Client-IP`,
 * `True-Client-IP`). Naming it replaces the `X-Forwarded-For` chain for the
 * client's address; `TRUSTED_PROXY_HOPS` must be set beside it.
 */
export const TrustedClientIpHeaderSchema = Schema.String.pipe(
  Schema.annotate({
    description:
      'The one header a declared proxy writes the client address into (TRUSTED_CLIENT_IP_HEADER), such as CF-Connecting-IP or X-Real-IP. Read only with TRUSTED_PROXY_HOPS set; it then replaces X-Forwarded-For for the client address. Default: unset (the address comes from X-Forwarded-For).',
    examples: ['CF-Connecting-IP', 'X-Real-IP', 'Fly-Client-IP'],
  }),
  Schema.check(Schema.isPattern(HEADER_NAME))
)

const isHeaderName = Schema.is(TrustedClientIpHeaderSchema)

/** Whether a header name is one the engine reads otherwise, or writes itself. */
const isReservedHeaderName = (name: string): boolean => {
  const lower = name.toLowerCase()
  return lower === 'x-forwarded-for' || lower === 'forwarded' || lower.startsWith('x-sovrium-')
}

/**
 * Why the environment's `TRUSTED_CLIENT_IP_HEADER` stops the start, or
 * `undefined` when it does not: a value that is not one header name, a name the
 * engine reads otherwise or writes itself, or a header named with no proxy
 * declared. Unset or blank is no header.
 */
export const trustedClientIpHeaderRefusal = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const raw = env[TRUSTED_CLIENT_IP_HEADER_VAR]
  const value = raw?.trim() ?? ''
  if (value === '') return undefined
  if (!isHeaderName(value)) {
    return `${TRUSTED_CLIENT_IP_HEADER_VAR} must name one HTTP header, such as CF-Connecting-IP or X-Real-IP; "${value}" is not one.`
  }
  if (isReservedHeaderName(value)) {
    return `${TRUSTED_CLIENT_IP_HEADER_VAR} cannot be "${value}": X-Forwarded-For is read through TRUSTED_PROXY_HOPS, Forwarded is not read, and X-Sovrium- headers are the engine's own. Name the header your proxy writes the client's address into.`
  }
  if (resolveTrustedProxyHops(env) < 1) {
    return `${TRUSTED_CLIENT_IP_HEADER_VAR} is set but TRUSTED_PROXY_HOPS is not: the header is believed only behind a declared proxy. Set TRUSTED_PROXY_HOPS to the number of proxies in front of the app, or unset ${TRUSTED_CLIENT_IP_HEADER_VAR}.`
  }
  return undefined
}

/**
 * The header `TRUSTED_CLIENT_IP_HEADER` names, as written, or `undefined` when
 * it is unset or blank.
 *
 * @throws Error with the refusal sentence when the value is refused
 *   ({@link trustedClientIpHeaderRefusal}).
 */
export const parseTrustedClientIpHeader = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const refusal = trustedClientIpHeaderRefusal(env)
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  if (refusal !== undefined) throw new Error(refusal)
  const value = env[TRUSTED_CLIENT_IP_HEADER_VAR]?.trim() ?? ''
  return value === '' ? undefined : value
}

/**
 * The header a request being served reads: the named one, or `undefined` when
 * the variable is unset or refused. Never throws: the boot already refused a
 * bad value, and a reader that cannot use it reads the chain, as with no
 * header named.
 */
export const resolveTrustedClientIpHeader = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined =>
  trustedClientIpHeaderRefusal(env) === undefined
    ? blankToUndefined(env[TRUSTED_CLIENT_IP_HEADER_VAR])
    : undefined
