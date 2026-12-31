/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError, createAuthMiddleware } from 'better-auth/api'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { ssoProviderForEmail, ssoProvidersOn } from '@/domain/models/app/auth/sso/sso-service'
import { resolveEnvInString } from '@/domain/models/app/env-reference-service'
import { notFoundError } from '../auth-not-found'
import { loopbackRequestOrigin } from './loopback-origin'
import { provisionRole } from './sso-account-hooks'
import { holdSamlErrorAddress, isSignOnEnd, normaliseRefusedSignOn } from './sso-refused-answer'
import type { SsoPluginContext } from '../sso-origins'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { Auth } from '@/domain/models/app/auth'
import type { SsoProvider } from '@/domain/models/app/auth/sso'
import type * as SsoPackage from '@better-auth/sso'
import type { BetterAuthPlugin } from 'better-auth'

/**
 * Single sign-on over OpenID Connect and SAML 2.0, for the identity providers
 * declared under `auth.sso` — and only those.
 *
 * Providers reach the plugin as `defaultSSO`. The plugin's own runtime surface
 * for adding, changing, listing and deleting providers (and for verifying a
 * domain) is removed from its endpoint map, so those paths answer 404: who can
 * sign people in is decided by the config file, never over HTTP.
 *
 * `domainVerification` is switched on only for its effect on configured
 * providers: the plugin then treats a provider as authoritative for its
 * `domains`, so an existing account whose address is on one of them may be
 * linked, and no other.
 *
 * `trustEmailVerified` stays off: it would let a provider's `email_verified`
 * flag alone link any existing account it names, on any domain. A provider
 * attaches only to accounts on its own `domains`, and under
 * `allowedEmailDomains` its proof (a verified claim read from its validated
 * token, or a SAML provider's signed assertion, for its own `domains` only) is
 * judged in `provider-proof-gate.ts`, on every road, by where the address came
 * from.
 */

export { guardSsoAccountLink, refuseClosedSsoSignUp } from './sso-account-hooks'

/**
 * The endpoints removed from the plugin: those that would let HTTP mutate or
 * enumerate the providers, and the callback without a provider id
 * (`/sso/callback`), so every sign-on through a provider ends at its own
 * callback or assertion consumer and the session it opens names its provider.
 */
const MANAGEMENT_ENDPOINTS = new Set([
  'callbackSSOShared',
  'registerSSOProvider',
  'listSSOProviders',
  'getSSOProvider',
  'updateSSOProvider',
  'deleteSSOProvider',
  'requestDomainVerification',
  'verifyDomain',
])

const OIDC_DEFAULT_SCOPES = ['openid', 'email', 'profile'] as const

/** The scopes sent: the declared ones, always including `openid`. */
const scopesOf = (provider: SsoProvider): readonly string[] => {
  const declared = provider.oidc?.scopes ?? OIDC_DEFAULT_SCOPES
  return declared.includes('openid') ? declared : ['openid', ...declared]
}

/** Extra claims carried through to `provisionUser`: the one the role mapping reads. */
const extraFieldsOf = (provider: SsoProvider): Record<string, string> =>
  provider.roleMapping === undefined
    ? {}
    : { [provider.roleMapping.claim]: provider.roleMapping.claim }

const toOidcConfig = (provider: SsoProvider, env: SsoPluginContext['envLookup']) => {
  const oidc = provider.oidc!
  const issuer = oidc.issuer.replace(/\/+$/, '')
  return {
    issuer,
    clientId: resolveEnvInString(oidc.clientId, env),
    clientSecret: resolveEnvInString(oidc.clientSecret, env),
    pkce: oidc.pkce ?? true,
    discoveryEndpoint: `${issuer}/.well-known/openid-configuration`,
    scopes: [...scopesOf(provider)],
    mapping: {
      email: oidc.claimMapping?.email ?? 'email',
      name: oidc.claimMapping?.name ?? 'name',
      image: oidc.claimMapping?.image ?? 'picture',
      extraFields: extraFieldsOf(provider),
    },
  }
}

/** Which assertion attributes carry the email and the name, with Sovrium's defaults. */
const samlMappingOf = (provider: SsoProvider) => {
  const declared = provider.saml?.attributeMapping
  return {
    email: declared?.email ?? 'email',
    name: declared?.name ?? 'displayName',
    firstName: declared?.firstName ?? 'firstName',
    lastName: declared?.lastName ?? 'lastName',
    extraFields: extraFieldsOf(provider),
  }
}

const toSamlConfig = (provider: SsoProvider, context: SsoPluginContext) => {
  const saml = provider.saml!
  const resolve = (value: string | undefined): string | undefined =>
    value === undefined ? undefined : resolveEnvInString(value, context.envLookup)
  const spEntityId =
    resolve(saml.spEntityId) ??
    `${context.baseURL}/api/auth/sso/saml2/sp/metadata?providerId=${provider.id}`
  const metadata = resolve(saml.metadata)
  const certs = saml.cert === undefined ? {} : { cert: resolve(saml.cert) }
  return {
    issuer: spEntityId,
    entryPoint: resolve(saml.entryPoint) ?? '',
    ...certs,
    audience: spEntityId,
    callbackUrl: '/',
    wantAssertionsSigned: true,
    idpMetadata:
      metadata === undefined ? { entityID: resolve(saml.entityId) ?? '', ...certs } : { metadata },
    spMetadata: { entityID: spEntityId },
    mapping: samlMappingOf(provider),
  }
}

const toDefaultSso = (provider: SsoProvider, context: SsoPluginContext) => ({
  providerId: provider.id,
  // The plugin reads a comma-separated list; an empty one routes nothing.
  domain: (provider.domains ?? []).join(','),
  ...(provider.type === 'oidc'
    ? { oidcConfig: toOidcConfig(provider, context.envLookup) }
    : { samlConfig: toSamlConfig(provider, context) }),
})

/**
 * Before the sign-in starts: a provider id the config does not declare, or an
 * email no provider owns, answers 404 here — rather than reaching the plugin's
 * database fallback for providers registered at runtime, which Sovrium never
 * stores.
 */
const guardSignInTarget = (providers: readonly SsoProvider[]) =>
  createAuthMiddleware(async (ctx) => {
    const body = (ctx.body ?? {}) as {
      readonly providerId?: unknown
      readonly email?: unknown
      readonly domain?: unknown
    }
    const known =
      typeof body.providerId === 'string'
        ? providers.some((provider) => provider.id === body.providerId)
        : typeof body.email === 'string'
          ? ssoProviderForEmail(providers, body.email) !== undefined
          : typeof body.domain === 'string'
            ? ssoProviderForEmail(providers, `x@${body.domain}`) !== undefined
            : false
    if (!known) {
      throw new APIError('NOT_FOUND', { message: 'No provider found for this sign-in' })
    }
    if (!returnsToThisApp(ctx.body)) {
      throw new APIError('FORBIDDEN', { message: 'Sign-in may only return to this app' })
    }
  })

/**
 * Whether a path is one of a provider's own addresses that a sign-on reaches:
 * its OIDC callback, its SAML metadata or its SAML assertion consumer.
 */
const isProviderAddress = (path: string | undefined): boolean =>
  path === '/sso/saml2/sp/metadata' ||
  (path ?? '').startsWith('/sso/saml2/sp/acs/') ||
  (path ?? '').startsWith('/sso/callback/')

/**
 * Before a provider's address runs: its provider (the `providerId` of the
 * query or of the path) must be one that is declared and on, else 404 with the
 * body of an address that does not exist, rather than the plugin's database
 * lookup for providers registered at runtime, which Sovrium never stores. A
 * callback reached so started no sign-on here, so there is no error address
 * to send it back to.
 */
const guardProviderAddress = (providers: readonly SsoProvider[]) =>
  createAuthMiddleware(async (ctx) => {
    const fromQuery = (ctx.query as { readonly providerId?: unknown } | undefined)?.providerId
    const fromPath = (ctx.params as { readonly providerId?: unknown } | undefined)?.providerId
    const providerId = typeof fromPath === 'string' ? fromPath : fromQuery
    if (!providers.some((provider) => provider.id === providerId)) throw notFoundError()
  })

const RETURN_FIELDS = ['callbackURL', 'errorCallbackURL', 'newUserCallbackURL'] as const

/**
 * Whether every address the sign-in returns to is a path of this app. The
 * identity providers' origins are trusted for fetching their keys and
 * tokens, never as a place to send a user after sign-in — so an absolute URL,
 * or a protocol-relative one, is refused rather than followed.
 */
const returnsToThisApp = (body: unknown): boolean =>
  RETURN_FIELDS.every((field) => {
    const value = (body as Record<string, unknown> | undefined)?.[field]
    return value === undefined || toSafeRedirectPath(value) !== undefined
  })

/**
 * On a loopback request without `BASE_URL`, the base address of the SSO flow
 * is read from the request's own `Host` (see `loopbackRequestOrigin`): that is
 * where the browser is, and where the provider must send it back to keep the
 * flow's state cookie in reach.
 */
const baseUrlFromLoopbackHost = createAuthMiddleware(async (ctx) => {
  const origin = loopbackRequestOrigin(ctx.headers)
  return origin === undefined
    ? undefined
    : { context: { context: { baseURL: `${origin}/api/auth` } } }
})

/**
 * The SSO package (OIDC discovery, SAML with its XML signature stack), loaded
 * the first time an app that declares `auth.sso` builds its plugin list —
 * never at start for an app that does not, which saves most of a hundred
 * milliseconds of every cold start.
 *
 * A synchronous `require`, not `import()`, for the reason `passkey.ts` gives:
 * the plugin list is built inside the synchronous `createAuthInstance`, and
 * the type-only import above keeps the inferred `auth.api` surface identical.
 * The literal specifier keeps the package inside the compiled binary.
 */
const loadSsoPackage = (): typeof SsoPackage =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred load, see above
  require('@better-auth/sso') as typeof SsoPackage

/**
 * One answer for a sign-on refused for its account, whichever check refused it
 * (`sso-refused-answer.ts`): the error address held before the sign-on ends,
 * the refusal rewritten after.
 */
const REFUSED_ANSWER_HOOKS = {
  before: {
    matcher: (ctx: { readonly path?: string }) => isSignOnEnd(ctx.path),
    handler: createAuthMiddleware(holdSamlErrorAddress),
  },
  after: {
    matcher: (ctx: { readonly path?: string }) => isSignOnEnd(ctx.path),
    handler: createAuthMiddleware(normaliseRefusedSignOn),
  },
} as const

/**
 * Build the SSO plugin for the declared providers that are on; `[]` when none
 * is declared. A provider whose `$env.` values are not all set is off
 * (`isSsoProviderOn`): it is left out of `defaultSSO` and of the sign-in guard,
 * so its sign-in, its callbacks, its assertion consumer and its metadata answer
 * as for a provider never declared, and it reaches nothing.
 */
export const buildSsoPlugin = (
  authConfig: Auth | undefined,
  context: SsoPluginContext,
  writeUserRole?: AuthHookPolicies['writeUserRole']
) => {
  const declared = authConfig?.sso ?? []
  if (authConfig === undefined || declared.length === 0) return []
  const providers = ssoProvidersOn(declared, context.envLookup)
  const { sso } = loadSsoPackage()
  const plugin = sso({
    defaultSSO: providers.map((provider) => toDefaultSso(provider, context)),
    domainVerification: { enabled: true },
    provisionUser: provisionRole(authConfig, writeUserRole),
    provisionUserOnEveryLogin: true,
    organizationProvisioning: { disabled: true },
    providersLimit: 0,
    trustEmailVerified: false,
  })
  // The overloads type the plugin without its `init` and `hooks`, which it
  // does carry at runtime; read them through Better Auth's own plugin shape.
  const { hooks } = plugin as BetterAuthPlugin
  const endpoints = Object.fromEntries(
    Object.entries(plugin.endpoints).filter(([name]) => !MANAGEMENT_ENDPOINTS.has(name))
  ) as typeof plugin.endpoints
  return [
    {
      ...plugin,
      endpoints,
      hooks: {
        ...hooks,
        before: [
          {
            matcher: (ctx: { readonly path?: string }) => isProviderAddress(ctx.path),
            handler: guardProviderAddress(providers),
          },
          ...(hooks?.before ?? []),
          {
            matcher: (ctx: { readonly path?: string }) => ctx.path === '/sign-in/sso',
            handler: guardSignInTarget(providers),
          },
          {
            matcher: (ctx: { readonly path?: string }) =>
              ctx.path === '/sign-in/sso' || (ctx.path ?? '').startsWith('/sso/'),
            handler: baseUrlFromLoopbackHost,
          },
          REFUSED_ANSWER_HOOKS.before,
        ],
        after: [...(hooks?.after ?? []), REFUSED_ANSWER_HOOKS.after],
      },
    },
  ]
}
