/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A call of a database function over HTTP, for a signed-in caller of one app
 * role. A function the app does not declare, one without `call`, and one whose
 * `call` does not name the caller's role all answer the same not-found error,
 * before anything reaches the database. The arguments are read by name and
 * handed to the repository as values, never as text of a statement.
 */

import { Data, Effect } from 'effect'
import {
  DatabaseFunctionRepository,
  type DatabaseFunctionCallError,
} from '@/application/ports/repositories/tables/database-function-repository'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { argumentTextOf } from '@/domain/models/app/postgres/functions/function-call-service'
import { callerRolesOf } from '@/domain/models/app/postgres/functions/function-validation'
import { callSecretSettings, type DatabaseSecretUnreadableError } from './database-secret-settings'
import type { SecretStore } from '@/application/ports/services/secret-store'
import type { DatabaseFunctionCallResponse } from '@/domain/models/api/tables/database-functions'
import type { App } from '@/domain/models/app'
import type { PostgresFunction } from '@/domain/models/app/postgres'

/**
 * A sentence the function raised, answered to its caller as written (400).
 * Its own tag so the log names the function and never the sentence, which
 * may hold a value the call read.
 */
export class DatabaseFunctionRaisedError extends Data.TaggedError('DatabaseFunctionRaisedError')<{
  readonly message: string
  readonly functionName: string
}> {}

/** A call that ran past its statement timeout. */
export class DatabaseFunctionTimeoutError extends Data.TaggedError('DatabaseFunctionTimeoutError')<{
  readonly message: string
}> {}

/** A call refused because the instance already runs as many calls as it may at once. */
export class DatabaseFunctionBusyError extends Data.TaggedError('DatabaseFunctionBusyError')<{
  readonly message: string
}> {}

/**
 * A call the database failed for a reason the caller is not told: the
 * internal-error answer. It carries the function's name and the SQLSTATE
 * only: the database's message can quote a value the call read, so neither
 * the answer nor the log holds it.
 */
export class DatabaseFunctionFailedError extends Data.TaggedError('DatabaseFunctionFailedError')<{
  readonly message: string
}> {}

/** The most rows an answer holds. */
const MAX_ROWS = 1000

/** The largest answer a call sends, in bytes of JSON. */
const MAX_ANSWER_BYTES = 5 * 1024 * 1024

/** The declared function a role may call, or `undefined` (one answer for every refusal). */
const callable = (app: App, role: string, name: string): PostgresFunction | undefined => {
  const declared = (app.postgres?.functions ?? []).find((candidate) => candidate.name === name)
  return declared !== undefined && callerRolesOf(declared, app).includes(role)
    ? declared
    : undefined
}

/** The refusal of the body's arguments, as its sentence, or `undefined`. */
const argumentsRefusal = (declared: PostgresFunction, body: unknown): string | undefined => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return "The body of a call is a JSON object of the function's arguments."
  }
  const names = (declared.arguments ?? []).map((argument) => argument.name)
  const missing = names.find((name) => !Object.hasOwn(body, name))
  if (missing !== undefined) {
    return `The function "${declared.name}" needs the argument "${missing}".`
  }
  const unknown = Object.keys(body).find((key) => !names.includes(key))
  return unknown === undefined
    ? undefined
    : `The function "${declared.name}" takes no argument "${unknown}".`
}

/** The values of the body's arguments, as the text each type casts, in declaration order. */
const valuesOf = (
  declared: PostgresFunction,
  body: Readonly<Record<string, unknown>>
): readonly (string | null)[] =>
  (declared.arguments ?? []).map((argument) => argumentTextOf(body[argument.name], argument.type))

type CallRefusal = Pick<
  DatabaseFunctionCallError,
  'reason' | 'argument' | 'raised' | 'sqlState' | 'cause'
>

/** The 400 sentence of a refusal that is the caller's to fix, or `undefined`. */
const validationSentenceOf = (
  declared: PostgresFunction,
  error: CallRefusal
): string | undefined => {
  const { name } = declared
  switch (error.reason) {
    case 'invalid-argument': {
      const type = declared.arguments?.find((argument) => argument.name === error.argument)?.type
      return `The argument "${String(error.argument)}" of the function "${name}" is not a valid ${String(type)}.`
    }
    case 'out-of-reach':
      return `The function "${name}" reads a table or a field your role does not read in full.`
    case 'write':
      return `The function "${name}" tried to write, and a function called over HTTP only reads.`
    case 'raised':
    case 'timeout':
    case 'busy':
    case 'failed':
      return undefined
  }
}

/** What the caller is told of a call the database refused. */
const refusalOf = (
  declared: PostgresFunction,
  error: CallRefusal
): Effect.Effect<
  never,
  | ValidationError
  | DatabaseFunctionRaisedError
  | DatabaseFunctionTimeoutError
  | DatabaseFunctionBusyError
  | DatabaseFunctionFailedError
> => {
  if (error.reason === 'raised') {
    return Effect.fail(
      new DatabaseFunctionRaisedError({
        message: String(error.raised),
        functionName: declared.name,
      })
    )
  }
  const sentence = validationSentenceOf(declared, error)
  if (sentence !== undefined) return Effect.fail(new ValidationError(sentence))
  if (error.reason === 'timeout') {
    return Effect.fail(
      new DatabaseFunctionTimeoutError({
        message: `The function "${declared.name}" did not finish within 5 seconds.`,
      })
    )
  }
  if (error.reason === 'busy') {
    return Effect.fail(
      new DatabaseFunctionBusyError({
        message: 'The database functions are busy: retry in a moment.',
      })
    )
  }
  return Effect.fail(
    new DatabaseFunctionFailedError({
      message: `The database function "${declared.name}" failed (SQLSTATE ${error.sqlState ?? 'none'})`,
    })
  )
}

/**
 * Call `name` for a caller of `role` with the JSON `body` of its arguments.
 * The declared secrets are resolved first, before the call takes its place
 * among the calls in flight and before any connection: a value the store
 * cannot give refuses the call with nothing sent to the database.
 */
export const callDatabaseFunctionProgram = (input: {
  readonly app: App
  readonly role: string
  readonly name: string
  readonly body: unknown
}): Effect.Effect<
  DatabaseFunctionCallResponse,
  | NotFoundError
  | ValidationError
  | DatabaseFunctionRaisedError
  | DatabaseFunctionTimeoutError
  | DatabaseFunctionBusyError
  | DatabaseFunctionFailedError
  | DatabaseSecretUnreadableError,
  DatabaseFunctionRepository | SecretStore
> =>
  Effect.gen(function* () {
    const declared = callable(input.app, input.role, input.name)
    if (declared === undefined) return yield* Effect.fail(new NotFoundError('Not found'))
    const refusal = argumentsRefusal(declared, input.body)
    if (refusal !== undefined) return yield* Effect.fail(new ValidationError(refusal))
    const values = valuesOf(declared, input.body as Readonly<Record<string, unknown>>)
    const secrets = yield* callSecretSettings({ app: input.app, role: input.role })
    const repository = yield* DatabaseFunctionRepository
    const outcome = yield* repository
      .call({ appRole: input.role, declared, values, secrets })
      .pipe(Effect.catch((error) => refusalOf(declared, error)))
    const answer: DatabaseFunctionCallResponse =
      outcome._tag === 'Value'
        ? { result: outcome.value }
        : { rows: outcome.rows.slice(0, MAX_ROWS), truncated: outcome.rows.length > MAX_ROWS }
    if (new TextEncoder().encode(JSON.stringify(answer)).length > MAX_ANSWER_BYTES) {
      return yield* Effect.fail(
        new ValidationError(`The function "${declared.name}" returned more than 5 MiB.`)
      )
    }
    return answer
  }).pipe(Effect.withSpan('tables.call-database-function-program'))
