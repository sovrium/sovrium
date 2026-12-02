/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// Must stay first: the compiled binary needs the polyfill installed before the
// passkey package's dependency graph initialises (see that module's comment).
import './reflect-metadata-polyfill'
import { createAuthMiddleware } from 'better-auth/api'
import { resolveServerOrigin } from '@/infrastructure/server/server-origin-live'
import type { Auth } from '@/domain/models/app/auth'
import type * as PasskeyPackage from '@better-auth/passkey'

/**
 * The passkey package, loaded the first time an app that declares
 * `auth.passkeys` builds its plugin list — never at start for an app that
 * does not. Its graph (WebAuthn verification, X.509 and ASN.1 parsing) is a
 * few dozen milliseconds of every cold start otherwise.
 *
 * A synchronous `require`, not `import()`: the plugin list is built inside the
 * synchronous `createAuthInstance`, whose return type every route reads, and
 * the module type comes from the type-only import above, so the inferred
 * `auth.api` surface is exactly what the static import produced. The literal
 * specifier is what keeps the package inside the compiled binary. The polyfill
 * import at the top of this file still runs first, as the comment there needs.
 */
const loadPasskeyPackage = (): typeof PasskeyPackage =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred load, see above
  require('@better-auth/passkey') as typeof PasskeyPackage

/** The endpoint whose sessions a passkey opened. */
export const PASSKEY_SIGN_IN_PATH = '/passkey/verify-authentication'

/** The declared base URL, parsed, or `undefined` when there is none or it does not parse. */
const baseUrlOrigin = (baseUrl: string | undefined): URL | undefined => {
  if (baseUrl === undefined) return undefined
  try {
    return new URL(baseUrl)
  } catch {
    return undefined
  }
}

/** A bind on every address, which loopback reaches as `localhost`. */
const EVERY_ADDRESS_ORIGIN = /^(https?):\/\/(?:0\.0\.0\.0|::|\[::\]):(\d{1,5})$/

/**
 * The origin a ceremony is expected from when `BASE_URL` is unset: the address
 * the server actually listens on, never one the request names.
 *
 * A server bound on every address is reached by a browser on the same machine
 * at `localhost` on the bound port, the only host a browser treats as a secure
 * context without TLS; that stands in for the wildcard.
 */
export const passkeyOriginOf = (serverOrigin: string): string => {
  const everyAddress = EVERY_ADDRESS_ORIGIN.exec(serverOrigin)
  if (everyAddress !== null) return `${everyAddress[1]}://localhost:${everyAddress[2]}`
  try {
    return new URL(serverOrigin).origin
  } catch {
    return serverOrigin
  }
}

/**
 * Build the passkey plugin when `auth.passkeys` is set; `[]` otherwise, so the
 * passkey endpoints answer 404.
 *
 * The relying party is derived from server configuration, never from the
 * request, so a request cannot choose the origin its own ceremony is checked
 * against. With `BASE_URL`, its host is the `rpID` and its origin the expected
 * `origin`, because a passkey is bound to the host it was created on. Without
 * it (a development machine) the expected origin is the address the server
 * bound (`passkeyOriginOf`), which a `PORT=0` boot learns only after the auth
 * instance exists: the plugin holds the list by reference and refreshes it
 * before each verification.
 *
 * Passkeys are created as discoverable credentials (`residentKey: required`)
 * so that "Sign in with a passkey" needs no email first.
 *
 * `declaredBaseUrl` is the value `createAuthInstance` built Better Auth's
 * `baseURL` from, so the relying party and the sign-in origin never diverge.
 */
export const buildPasskeyPlugin = (
  authConfig: Auth | undefined,
  appName: string | undefined,
  declaredBaseUrl?: string
) => {
  if (!authConfig?.passkeys) return []
  const config = typeof authConfig.passkeys === 'boolean' ? {} : authConfig.passkeys
  const base = baseUrlOrigin(declaredBaseUrl)
  const { passkey } = loadPasskeyPackage()
  // One slot, held by reference by the plugin's options and rewritten in place.
  const boundOrigins: string[] = [passkeyOriginOf(resolveServerOrigin())]
  const plugin = passkey({
    ...(base === undefined
      ? { origin: boundOrigins }
      : { rpID: base.hostname, origin: base.origin }),
    ...((config.rpName ?? appName) ? { rpName: config.rpName ?? appName } : {}),
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  })
  if (base !== undefined) return [plugin]
  const refreshBoundOrigin = createAuthMiddleware(async () => {
    // Every request writes the same server-side value: no request can steer it.
    boundOrigins[0] = passkeyOriginOf(resolveServerOrigin())
  })
  return [
    { ...plugin, hooks: { before: [{ matcher: isVerification, handler: refreshBoundOrigin }] } },
  ]
}

const isVerification = (ctx: { readonly path?: string }): boolean =>
  ctx.path === '/passkey/verify-registration' || ctx.path === PASSKEY_SIGN_IN_PATH
