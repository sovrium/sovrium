/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure on-or-off judgement of a social sign-in provider (an entry of the
 * `oauth` strategy's `providers`), the counterpart of the single sign-on one in
 * `sso-service.ts`.
 *
 * A social provider reads its credentials from two variables named after it:
 * `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET`. It is ON when both
 * hold a value that is not empty (a value of spaces only counts as unset), and
 * OFF otherwise. Every road reads an off provider as one never listed: no page
 * draws its button, its sign-in and its callback answer 404, and the start
 * names it once with the variables to set, never a value.
 *
 * The hosting platform's sign-in is not a social provider: the caller says
 * whether its own variables are set, and the social rule never judges it.
 */

/** The environment the judgement reads: variable names to their values. */
export type SocialProviderEnv = Readonly<Record<string, string | undefined>>

/** The two variables a social provider reads its credentials from, in this order. */
export const socialProviderVariables = (provider: string): readonly [string, string] => {
  const prefix = provider.toUpperCase()
  return [`${prefix}_CLIENT_ID`, `${prefix}_CLIENT_SECRET`]
}

/** The variables of `provider` holding no value: unset, empty, or nothing but spaces. */
export const unsetSocialProviderVariables = (
  provider: string,
  env: SocialProviderEnv
): readonly string[] =>
  socialProviderVariables(provider).filter((name) => (env[name] ?? '').trim() === '')

/** Whether `provider` is ON: both of its variables hold a value. The ONE judgement. */
export const isSocialProviderOn = (provider: string, env: SocialProviderEnv): boolean =>
  unsetSocialProviderVariables(provider, env).length === 0

/** The providers that are on, in their declared order. */
export const socialProvidersOn = (
  providers: readonly string[],
  env: SocialProviderEnv
): readonly string[] => providers.filter((provider) => isSocialProviderOn(provider, env))

/** `A` or `A and B`: a provider names at most two variables. */
const listed = (names: readonly string[]): string => names.join(' and ')

/**
 * The start-time line naming each provider that is off and the variables to
 * set, never a value: one line per provider, nothing for a provider that is on.
 */
export const offSocialProviderWarnings = (
  providers: readonly string[],
  env: SocialProviderEnv
): readonly string[] =>
  providers
    .map((provider) => ({ provider, unset: unsetSocialProviderVariables(provider, env) }))
    .filter(({ unset }) => unset.length > 0)
    .map(
      ({ provider, unset }) =>
        `Social sign-in provider "${provider}" is off: set ${listed(unset)} to turn it on.`
    )

/** The hosting platform's sign-in, as the caller read it from its own variables. */
export interface PlatformSignIn {
  readonly id: string
  readonly on: boolean
}

/**
 * Whether an `oauth` sign-in form naming `provider` is drawn: the hosting
 * platform's sign-in when its variables are set, else a provider the strategy
 * lists that is on. Any other id draws nothing, since it could sign no one in.
 */
export const isOauthSignInProviderOn = (
  provider: string,
  listed: readonly string[],
  env: SocialProviderEnv,
  platform: PlatformSignIn
): boolean =>
  provider === platform.id
    ? platform.on
    : listed.includes(provider) && isSocialProviderOn(provider, env)
