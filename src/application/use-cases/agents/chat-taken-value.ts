/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the AI chat answers when a write it makes for someone is refused over
 * a `unique` value another record already holds.
 *
 * The records API's own rule decides (`callerMaySeeUniqueConflict`): she is
 * told which field held the write back when she could read the value on every
 * record holding it, and is otherwise answered as for a write out of her
 * reach — the records API's `404`, naming no field. Only the sentence is the
 * chat's.
 */

import { Effect } from 'effect'
import { buildSyntheticSession } from '@/application/use-cases/automations/build-guest-session'
import { callerMaySeeUniqueConflict } from '@/application/use-cases/tables/unique-conflict-caller'
import { findConstraintFieldName, findConstraintViolation } from '@/domain/errors/driver-failure'
import { UniqueConstraintViolationError } from '@/domain/errors/unique-constraint-violation-error'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { UniqueWrite } from '@/application/use-cases/tables/unique-conflict-answer-program'
import type { App } from '@/domain/models/app'

/** The person a chat write is made for, as the taken-value answer judges her. */
export interface TakenValueCaller {
  readonly app: App
  readonly userId: string
  readonly userRole: string
  readonly userGroups: readonly string[]
}

/** How a write refused over a taken value is answered: told, or out of her reach. */
export type TakenValueAnswer =
  { readonly kind: 'told'; readonly message: string } | { readonly kind: 'out-of-reach' }

/**
 * Whether a write's failure is the table's uniqueness rule refusing a taken
 * value: the tagged error a write road raises, or the driver's own refusal
 * beneath a database failure.
 */
export const isTakenValue = (error: unknown): boolean =>
  error instanceof UniqueConstraintViolationError || findConstraintViolation(error) === 'unique'

/**
 * The field a taken value was refused in, when it can be told — only ever a
 * field of `written`, the person's own write.
 */
export const takenFieldOf = (
  error: unknown,
  written: Readonly<Record<string, unknown>>
): string | undefined =>
  (error instanceof UniqueConstraintViolationError ? error.fieldName : undefined) ??
  findConstraintFieldName(error, Object.keys(written))

/** The clause naming the field whose value is taken, when the write road could tell. */
const takenClause = (fieldName: string | undefined): string =>
  fieldName === undefined
    ? 'another record already holds one of its values.'
    : `another record already holds this value of "${fieldName}".`

/** The sentence for a create into `tableName` refused over a taken value. */
export const takenCreateMessage = (tableName: string, fieldName: string | undefined): string =>
  `No record was created in "${tableName}": ${takenClause(fieldName)}`

/** The sentence for an update of record `recordId` refused over a taken value. */
export const takenUpdateMessage = (
  tableName: string,
  recordId: string,
  fieldName: string | undefined
): string => `Record #${recordId} in "${tableName}" was not updated: ${takenClause(fieldName)}`

/**
 * The answer to a write of `write` into `tableName` that a taken value refused:
 * `message` when the caller may see the conflict, out of her reach otherwise.
 */
export const answerTakenValue = Effect.fn('agents.answer-chat-taken-value')(function* (
  caller: TakenValueCaller,
  tableName: string,
  refused: { readonly write: UniqueWrite; readonly message: string }
) {
  const table = findTableByName(caller.app.tables, tableName)
  if (table === undefined) return { kind: 'out-of-reach' } satisfies TakenValueAnswer
  const sees = yield* callerMaySeeUniqueConflict({
    session: buildSyntheticSession(caller.userId),
    app: caller.app,
    table,
    write: refused.write,
    caller: { userRole: caller.userRole, userGroups: caller.userGroups },
  })
  const answer: TakenValueAnswer = sees
    ? { kind: 'told', message: refused.message }
    : { kind: 'out-of-reach' }
  return answer
})
