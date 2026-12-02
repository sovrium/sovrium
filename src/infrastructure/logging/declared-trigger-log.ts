/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one log line a failure inside a declared trigger leaves, and the one the
 * trigger guard's refusal leaves: never anything else the error carried (its
 * message can quote a statement or a record's value).
 *
 * The database's error names the trigger context schema and the function that
 * failed, not the trigger: one function may serve several triggers. Each start
 * registers the triggers of its database's context here (the context is named
 * after the database, so two servers in one process never share an entry),
 * and the failed statement's relation tells two triggers of one function apart.
 */

import {
  declaredTriggerFailureOf,
  KEPT_SOMETHING_SENTENCE,
  triggerGuardRefusalOf,
  writtenRelationOf,
  type DeclaredTriggerFailure,
} from '@/domain/errors/declared-trigger-error'
import { readSqlState } from '@/domain/errors/driver-failure'

/** A declared trigger as its log line names it. */
export interface RegisteredTrigger {
  /** The declared name. */
  readonly name: string
  /** The table as the app declares it. */
  readonly table: string
  /** The relation it fires on. */
  readonly relation: string
  readonly functionName: string
}

const registered = new Map<string, readonly RegisteredTrigger[]>()

/** Register the declared triggers of the database whose trigger context is `context`. */
export const registerDeclaredTriggers = (
  context: string,
  triggers: readonly RegisteredTrigger[]
): void => {
  if (triggers.length === 0) registered.delete(context)
  else registered.set(context, triggers)
}

/** What a declared trigger did to the write, as its line says it. */
type TriggerOutcome = 'failed' | 'refused the write'

/** The line naming the trigger a failure happened in, and its code: nothing else of the error. */
const failureLine = (
  error: unknown,
  failure: DeclaredTriggerFailure,
  outcome: TriggerOutcome
): string => {
  const relation = writtenRelationOf(error)
  const candidates = (registered.get(failure.context) ?? []).filter(
    (trigger) => trigger.functionName === failure.functionName
  )
  const trigger = candidates.find((one) => one.relation === relation) ?? candidates[0]
  return trigger === undefined
    ? `The database trigger running "${failure.functionName}" of "${relation ?? 'a table'}" ${outcome} (${failure.sqlState}).`
    : `The database trigger "${trigger.name}" of "${trigger.table}" ${outcome} (${failure.sqlState}).`
}

/**
 * The guard's line for its own refusal, or `undefined`: its sentence filled
 * with the relation the statement wrote, never the error's message.
 */
const guardLine = (error: unknown): string | undefined =>
  triggerGuardRefusalOf(error, readSqlState) === undefined
    ? undefined
    : KEPT_SOMETHING_SENTENCE.replace('%s', writtenRelationOf(error) ?? 'a table')

/**
 * The line to log for `error` when it is a failure inside a declared trigger
 * that is not its raised sentence, or the guard's refusal; `undefined` for any
 * other error, which is logged as every error is.
 *
 * A failure inside a declared trigger is read first: it is the trigger's
 * whatever its code, the guard's own included.
 */
export const declaredTriggerLogLine = (error: unknown): string | undefined => {
  const failure = declaredTriggerFailureOf(error, readSqlState)
  if (failure === undefined) return guardLine(error)
  return failure.sqlState === 'P0001' ? undefined : failureLine(error, failure, 'failed')
}

/**
 * The one line a log or an error report may carry for `error` when it is a
 * failure inside a declared trigger (its raised sentence included) or the
 * guard's refusal: the trigger's name and the code, or the guard's sentence.
 * `undefined` for any other error.
 */
export const boundedTriggerLine = (error: unknown): string | undefined => {
  const failure = declaredTriggerFailureOf(error, readSqlState)
  if (failure === undefined) return guardLine(error)
  return failureLine(error, failure, failure.sqlState === 'P0001' ? 'refused the write' : 'failed')
}
