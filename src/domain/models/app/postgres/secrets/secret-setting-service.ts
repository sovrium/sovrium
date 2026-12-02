/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a declared database secret reaches SQL: the setting it is read under,
 * which callers read its value, and which writes hand it to the triggers.
 * Pure: the value itself is resolved by the application layer and travels as
 * a bound value, never through these functions' text.
 */

import type { PostgresSecret } from './secret'

/** What every secret's setting name starts with: SQL reads `sovrium_secret.<name>`. */
export const SECRET_SETTING_PREFIX = 'sovrium_secret.'

/** The setting a secret is read under, built from its validated name. */
export const secretSettingName = (name: string): string => `${SECRET_SETTING_PREFIX}${name}`

/** One setting handed to a transaction: its name and the value it holds there. */
export interface SecretSetting {
  readonly setting: string
  readonly value: string
}

/** A secret as these functions read it. */
export type SecretLike = Pick<PostgresSecret, 'name' | 'roles' | 'triggers'>

/**
 * Whether a caller of `role` reads the secret's value: `roles` lists it, or
 * says `authenticated` and `role` is one the app declares.
 */
export const secretListsRole = (
  secret: Pick<SecretLike, 'roles'>,
  role: string,
  declaredRoles: readonly string[]
): boolean =>
  secret.roles === 'authenticated' ? declaredRoles.includes(role) : secret.roles.includes(role)

/** The secrets an app hands to its triggers: those saying `triggers: true`. */
export const triggerSecretsOf = <S extends SecretLike>(
  secrets: readonly S[] | undefined
): readonly S[] => (secrets ?? []).filter((secret) => secret.triggers === true)

/**
 * Whether a records API write on `table` by a caller of `role` hands the
 * trigger secrets to its transaction: the table carries a declared trigger and
 * some secret marked `triggers: true` lists the role. Every other write hands
 * nothing, and costs no statement.
 */
export const handsTriggerSecrets = (input: {
  readonly secrets: readonly SecretLike[] | undefined
  readonly triggers: ReadonlyArray<{ readonly table: string }> | undefined
  readonly table: string
  readonly role: string
  readonly declaredRoles: readonly string[]
}): boolean =>
  (input.triggers ?? []).some((trigger) => trigger.table === input.table) &&
  triggerSecretsOf(input.secrets).some((secret) =>
    secretListsRole(secret, input.role, input.declaredRoles)
  )

/** Whether a value holds a NUL character, which a database setting cannot carry. */
export const holdsNul = (value: string): boolean => value.includes('\u0000')
