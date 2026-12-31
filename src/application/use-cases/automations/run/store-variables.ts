/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { SecretStore, type SecretRead } from '@/application/ports/services/secret-store'
import {
  storeReferenceOf,
  storeVariablesReadBy,
  type StoreReference,
} from '@/domain/models/app/env-store-service'
import { parseSecretStore, type SecretStoreConfig } from '@/domain/models/process-env/secret-store'
import { EMPTY_RUN_ACCUMULATOR, type RunAccumulator } from './types'
import type { App } from '@/domain/models/app'

/**
 * What a run reads from the secret store before its first step: the values
 * of its store variables, merged over the environment the run sees, or the
 * accumulator the run ends with, no step run.
 */
export type StoreVariables =
  { readonly values: Readonly<Record<string, string>> } | { readonly refused: RunAccumulator }

const NONE: StoreVariables = { values: {} }

/** The store as configured, or `undefined` when there is none (or the boot would have refused it). */
export const configuredStore = (env: Readonly<Record<string, string | undefined>>) => {
  try {
    return parseSecretStore(env)
  } catch {
    return undefined
  }
}

const ended = (runStatus: 'skipped' | 'failure', runError: string): StoreVariables => ({
  refused: { ...EMPTY_RUN_ACCUMULATOR, runStatus, runError, halted: true },
})

/** Why the store gave no value: a path it could not read, or a key it does not hold. */
export type StoreReadRefusal =
  | { readonly _tag: 'Unreadable'; readonly path: string; readonly reason: string }
  | { readonly _tag: 'Missing'; readonly reference: StoreReference }

/** The secret at each path the references read, one read per path, or the error of the first that failed. */
const readPaths = (store: SecretStoreConfig, references: readonly StoreReference[]) =>
  Effect.gen(function* () {
    const secrets = yield* SecretStore
    const paths = [...new Set(references.map((reference) => reference.path))]
    return yield* Effect.forEach(
      paths,
      (path) =>
        secrets.read(store, path).pipe(
          Effect.map((read) => [path, read] as const),
          Effect.mapError((error): StoreReadRefusal => ({
            _tag: 'Unreadable',
            path,
            reason: error.reason,
          }))
        ),
      { concurrency: 4 }
    ).pipe(Effect.map((reads) => new Map<string, SecretRead>(reads)))
  })

/** The values of every reference, or the first one the store does not hold. */
const valuesOf = (
  references: readonly StoreReference[],
  reads: ReadonlyMap<string, SecretRead>
): Effect.Effect<Readonly<Record<string, string>>, StoreReadRefusal> => {
  const valued = references.map((reference) => {
    const read = reads.get(reference.path)
    const value = read?.found === true ? read.keys[reference.key] : undefined
    return { reference, value }
  })
  const missing = valued.find(({ value }) => value === undefined)
  if (missing !== undefined) return Effect.fail({ _tag: 'Missing', reference: missing.reference })
  return Effect.succeed(
    Object.fromEntries(valued.map(({ reference, value }) => [reference.variable, value ?? '']))
  )
}

/**
 * The value of each store reference, by variable, reading each path once; or
 * why the first could not be read: a path the store did not answer, refused or
 * answered an error for, or a key or path it does not hold. Never a value or
 * a credential in the refusal. Shared by a run and by the database secrets.
 */
export const readStoreReferences = (
  store: SecretStoreConfig,
  references: readonly StoreReference[]
): Effect.Effect<Readonly<Record<string, string>>, StoreReadRefusal, SecretStore> =>
  readPaths(store, references).pipe(
    Effect.flatMap((reads) => valuesOf(references, reads)),
    Effect.withSpan('automations.read-store-references')
  )

/**
 * Read the store variables the run's steps and the connections they name
 * read. With no store on the instance, nothing is read: such a variable is
 * read from the environment like any other.
 *
 * A key or path the store does not hold skips the run, naming the variable
 * and `path#key`; a store that does not answer, refuses or answers an error
 * fails it before its first step, naming the variable and the path and never
 * a value or a credential.
 */
export const readStoreVariables = (input: {
  readonly app: App
  readonly steps: unknown
}): Effect.Effect<StoreVariables, never, SecretStore> =>
  Effect.gen(function* () {
    const store = configuredStore(yield* ProcessEnv)
    if (store === undefined) return NONE
    const declared = storeVariablesReadBy({
      env: input.app.env,
      steps: input.steps,
      connections: input.app.connections,
    })
    if (declared.length === 0) return NONE
    const parsed = declared.map((variable) => storeReferenceOf(variable))
    const unreadable = parsed.find((reference) => reference !== undefined && 'refusal' in reference)
    if (unreadable !== undefined && 'refusal' in unreadable) {
      return ended('failure', unreadable.refusal)
    }
    const references = parsed.filter(
      (reference): reference is StoreReference => reference !== undefined && 'path' in reference
    )
    const read = yield* Effect.result(readStoreReferences(store, references))
    if (read._tag === 'Success') return { values: read.success }
    const refusal = read.failure
    if (refusal._tag === 'Missing') {
      const { variable, written } = refusal.reference
      return ended(
        'skipped',
        `${variable} is not set: the secret store holds nothing at ${written}`
      )
    }
    const names = references
      .filter((reference) => reference.path === refusal.path)
      .map((reference) => reference.variable)
      .join(', ')
    return ended(
      'failure',
      `${names} could not be read from the secret store at ${refusal.path}: ${refusal.reason}`
    )
  }).pipe(Effect.withSpan('automations.read-store-variables'))
