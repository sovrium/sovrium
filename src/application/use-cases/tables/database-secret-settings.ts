/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The settings a database transaction is handed for the secrets an app
 * declares in `postgres.secrets`: each secret's setting name, and the value a
 * caller of one role reads there, resolved before the database is touched.
 *
 * A value comes from where the variable `env` declares says: the secret store
 * (`fromStore`, with a store on the instance, read through the same code a run
 * reads it with, so its cache and its refusals are the store's own), else the
 * environment, else the variable's `default`. A secret the caller's role does
 * not read is handed the empty string and its store is never asked.
 */

import { Data, Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  configuredStore,
  readStoreReferences,
} from '@/application/use-cases/automations/run/store-variables'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import {
  storeReferenceOf,
  storeVariablesReadBySecrets,
} from '@/domain/models/app/env-store-service'
import { declaredRoleNames } from '@/domain/models/app/postgres/functions/function-validation'
import {
  handsTriggerSecrets,
  holdsNul,
  secretListsRole,
  secretSettingName,
  triggerSecretsOf,
  type SecretSetting,
} from '@/domain/models/app/postgres/secrets/secret-setting-service'
import type { SecretStore } from '@/application/ports/services/secret-store'
import type { App } from '@/domain/models/app'
import type { PostgresSecret } from '@/domain/models/app/postgres'

/**
 * A secret's value could not be had: the internal-error answer, which names
 * neither the secret nor the store. Its message is the log line, naming the
 * secret and the store's reason, never a value or the store's credential.
 */
export class DatabaseSecretUnreadableError extends Data.TaggedError(
  'DatabaseSecretUnreadableError'
)<{
  readonly message: string
}> {}

/** Who reads the secrets: the database functions of a call, or the triggers of a write. */
type Reader = 'functions' | 'triggers'

/** The refusal of one secret's value, worded for the log. */
const unreadable = (secret: PostgresSecret, reader: Reader, reason: string) =>
  new DatabaseSecretUnreadableError({
    message: `The secret "${secret.name}" of the database ${reader} could not be read from the secret store: ${reason}.`,
  })

/** The value of one secret a listed caller reads, from the store or the environment. */
const valueOf = (app: App, secret: PostgresSecret, reader: Reader) =>
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    const store = configuredStore(env)
    const [stored] = storeVariablesReadBySecrets({ env: app.env, secrets: [secret] })
    const reference = stored === undefined ? undefined : storeReferenceOf(stored)
    if (store === undefined || reference === undefined) {
      return buildEnvLookup(app.env, env)[secret.env] ?? ''
    }
    if ('refusal' in reference) return yield* unreadable(secret, reader, reference.refusal)
    const read = yield* Effect.result(readStoreReferences(store, [reference]))
    if (read._tag === 'Success') return read.success[reference.variable] ?? ''
    const refusal = read.failure
    return yield* unreadable(
      secret,
      reader,
      refusal._tag === 'Missing'
        ? `it holds nothing at ${refusal.reference.written}`
        : refusal.reason
    )
  })

/** Each secret's setting, holding its value for a caller of `role`, the empty string otherwise. */
const settingsOf = (
  app: App,
  secrets: readonly PostgresSecret[],
  role: string,
  reader: Reader
): Effect.Effect<readonly SecretSetting[], DatabaseSecretUnreadableError, SecretStore> =>
  Effect.forEach(secrets, (secret) =>
    Effect.gen(function* () {
      const setting = secretSettingName(secret.name)
      if (!secretListsRole(secret, role, declaredRoleNames(app))) return { setting, value: '' }
      const value = yield* valueOf(app, secret, reader)
      if (holdsNul(value)) {
        return yield* new DatabaseSecretUnreadableError({
          message: `The secret "${secret.name}" of the database ${reader} holds a NUL character.`,
        })
      }
      return { setting, value }
    })
  )

/**
 * The settings a database function call is handed: EVERY declared secret, its
 * value for a caller of `role` the secret lists, the empty string for any
 * other, so nothing another user left under that name is ever what a call reads.
 */
export const callSecretSettings = (input: {
  readonly app: App
  readonly role: string
}): Effect.Effect<readonly SecretSetting[], DatabaseSecretUnreadableError, SecretStore> =>
  settingsOf(input.app, input.app.postgres?.secrets ?? [], input.role, 'functions').pipe(
    Effect.withSpan('tables.call-secret-settings')
  )

/**
 * The settings a records API write on `table` by a caller of `role` hands its
 * triggers: every secret marked `triggers: true`, its value when it lists the
 * role, the empty string otherwise; none at all unless the table carries a
 * declared trigger and some such secret lists the role, so every other write
 * costs nothing.
 */
export const triggerSecretSettings = (input: {
  readonly app: App
  readonly role: string
  readonly table: string
}): Effect.Effect<readonly SecretSetting[], DatabaseSecretUnreadableError, SecretStore> => {
  const { app, role, table } = input
  const secrets = triggerSecretsOf(app.postgres?.secrets)
  const hands = handsTriggerSecrets({
    secrets,
    triggers: app.postgres?.triggers,
    table,
    role,
    declaredRoles: declaredRoleNames(app),
  })
  return (hands ? settingsOf(app, secrets, role, 'triggers') : Effect.succeed([])).pipe(
    Effect.withSpan('tables.trigger-secret-settings')
  )
}
