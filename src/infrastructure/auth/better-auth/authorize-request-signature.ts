/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The part of the sign-in library's instance the check reads: its secret. */
interface SecretHolder {
  readonly $context: Promise<{ readonly secret: string }>
}

/**
 * Whether an authorization request carried to the consent screen is one this
 * server signed and still within its lifetime: the library's own check, with
 * the server's secret (an HMAC compared in constant time, and its `exp`). A
 * request altered on the way, or past its lifetime, is refused before the
 * screen is drawn, rather than only when Allow is pressed.
 *
 * The library is imported on first use, never statically: this module is
 * reached from the route table every app loads, and an app without sign-in
 * must load no sign-in library module (`layers/app-layer.test.ts`). Only an
 * app with sign-in calls it, and its instance has loaded the module already,
 * so the import resolves at once.
 *
 * @param authInstance - the app's sign-in library instance
 * @param query - the consent screen's query, without its leading `?`
 * @returns `true` when the signature and the lifetime both hold
 */
export const isSignedAuthorizeRequest = async (
  authInstance: SecretHolder,
  query: string
): Promise<boolean> => {
  const { verifyOAuthQueryParams } = await import('@better-auth/oauth-provider')
  return verifyOAuthQueryParams(query, (await authInstance.$context).secret)
}
