/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The harness's sign-up policy for `startServerWithSchema`.
 *
 * WHAT: a config that declares `auth` and leaves `auth.allowSignUp` absent is
 * booted with `allowSignUp: true`. Nothing else is touched: a config without
 * `auth` stays without it, and an explicit `allowSignUp` (true or false) is
 * always kept as written.
 *
 * WHY: hundreds of specs create their actors through the `signUp` /
 * `createAuthenticated*` fixtures, which POST `/api/auth/sign-up/email`. They test
 * tables, pages, automations and the rest, not the registration default: the engine
 * closes registration unless the config opens it. Open sign-up is therefore the
 * HARNESS's explicit choice, made once here rather than in every spec's schema.
 *
 * HOW TO OPT OUT: a spec that tests the ENGINE's default boots with
 * `startServerWithSchema(schema, { authPolicy: 'engine' })`, which hands the
 * config over exactly as written. A spec that wants sign-up closed simply says
 * `allowSignUp: false`; its accounts come from `seedDirectoryAccounts`
 * (`./auth-accounts`, directory rows that cannot sign in), the `AUTH_ADMIN_*`
 * bootstrap, or an admin's `create-user` / invitation.
 *
 * Only `startServerWithSchema` (and so `startAuthenticatedServerWithSchema`)
 * applies it. The config-FILE helpers (`startCliWithConfigFile`,
 * `startCliServerWithConfig`, `startBootstrapServer`, `captureCliCommand`)
 * boot the file the spec wrote, so a spec that signs up through one of them
 * states `allowSignUp: true` in that file itself.
 */

/** `'harness'` (default) applies the policy; `'engine'` boots the config as written. */
export type AuthPolicy = 'harness' | 'engine'

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Return `schema` with `auth.allowSignUp: true` when it declares `auth` without
 * the key, and `schema` itself (same reference) in every other case.
 */
export function applyHarnessAuthPolicy<T>(schema: T, policy: AuthPolicy = 'harness'): T {
  if (policy === 'engine' || !isPlainObject(schema)) return schema
  const auth = schema['auth']
  if (!isPlainObject(auth) || 'allowSignUp' in auth) return schema
  return { ...schema, auth: { ...auth, allowSignUp: true } } as T
}
