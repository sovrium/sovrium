/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium validate`, a start and a reload refuse in `postgres.secrets`
 * from the file alone, beyond the shape: a variable `env` does not declare,
 * one that may be unset, one Sovrium reads for its own access, a role the app
 * does not declare, a role no function's `call` names (unless the secret is
 * handed to triggers), and a secret handed to triggers in an app that declares
 * none.
 *
 * Pure, and free of any other slug: the app is read in the minimal shapes below.
 */

import type { PostgresSecret } from './secret'

/** A declared variable, as the secret checks read it. */
export interface SecretEnvLike {
  readonly key: string
  readonly required?: boolean | undefined
  readonly default?: string | undefined
}

/** What the secret checks read of an app and its `postgres` block. */
export interface SecretChecksInput {
  readonly env: ReadonlyArray<SecretEnvLike> | undefined
  /** Every role the app declares. */
  readonly declaredRoles: readonly string[]
  /** Every role some function's `call` names. */
  readonly callerRoles: readonly string[]
  /** Whether `postgres.triggers` declares at least one trigger. */
  readonly declaresTriggers: boolean
}

/**
 * The variables Sovrium reads for its own access, which a secret for SQL may
 * not name: every `SOVRIUM_` variable, and these.
 */
const ENGINE_ACCESS_VARIABLES: ReadonlySet<string> = new Set([
  'DATABASE_URL',
  'DATABASE_READ_REPLICA_URLS',
  'AUTH_SECRET',
  'VAULT_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'STORAGE_S3_ACCESS_KEY_ID',
  'STORAGE_S3_SECRET_ACCESS_KEY',
])

/** Whether Sovrium reads `key` for its own access. */
export const isEngineAccessVariable = (key: string): boolean =>
  key.startsWith('SOVRIUM_') || ENGINE_ACCESS_VARIABLES.has(key)

/** The refusal of the variable a secret reads, or `undefined`. */
const variableRefusal = (
  secret: PostgresSecret,
  env: ReadonlyArray<SecretEnvLike> | undefined
): string | undefined => {
  const lead = `postgres.secrets: the secret "${secret.name}" reads ${secret.env}`
  const declared = (env ?? []).find((variable) => variable.key === secret.env)
  if (declared === undefined) return `${lead}, which env does not declare.`
  if (declared.required === false && declared.default === undefined) {
    return `${lead}, which may be unset: a secret read from SQL always has a value. Remove required: false, or give it a default.`
  }
  return isEngineAccessVariable(secret.env)
    ? `${lead}, which Sovrium reads for its own access: a secret for SQL is a variable of the app's own.`
    : undefined
}

/**
 * A role the secret names that no function's `call` names, or `undefined`.
 * With `authenticated`, the secret is read by nobody only when no function
 * has a `call` at all.
 */
const silentRoleOf = (
  secret: PostgresSecret,
  callerRoles: readonly string[]
): string | undefined => {
  if (secret.roles !== 'authenticated') {
    return secret.roles.find((role) => !callerRoles.includes(role))
  }
  return callerRoles.length === 0 ? 'authenticated' : undefined
}

/** The refusal of the roles a secret names, or `undefined`. */
const rolesRefusal = (secret: PostgresSecret, input: SecretChecksInput): string | undefined => {
  const lead = `postgres.secrets: the secret "${secret.name}" names the role`
  const roles = secret.roles === 'authenticated' ? input.declaredRoles : secret.roles
  const undeclared = roles.find((role) => !input.declaredRoles.includes(role))
  if (undeclared !== undefined) {
    return `${lead} "${undeclared}", which this app does not declare.`
  }
  if (secret.triggers === true) return undefined
  const silent = silentRoleOf(secret, input.callerRoles)
  return silent === undefined
    ? undefined
    : `${lead} "${silent}", which calls no database function: list a role that some function's call names.`
}

/** The refusal of a secret handed to triggers in an app that declares none, or `undefined`. */
const triggersRefusal = (secret: PostgresSecret, input: SecretChecksInput): string | undefined =>
  secret.triggers === true && !input.declaresTriggers
    ? `postgres.secrets: the secret "${secret.name}" is handed to triggers, but postgres.triggers declares none.`
    : undefined

/** The first refusal of `postgres.secrets`, in the order the secrets are declared, or `undefined`. */
export const secretsRefusal = (
  secrets: readonly PostgresSecret[],
  input: SecretChecksInput
): string | undefined =>
  secrets
    .map(
      (secret) =>
        variableRefusal(secret, input.env) ??
        rolesRefusal(secret, input) ??
        triggersRefusal(secret, input)
    )
    .find((refusal) => refusal !== undefined)
