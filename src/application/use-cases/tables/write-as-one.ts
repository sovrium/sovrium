/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Several steps of one record write made as ONE transaction, joining the
 * enclosing one when there is one (`RecordWriteUnit`).
 */

import { Effect } from 'effect'
import { insideWriteUnit } from '@/application/ports/contracts/after-commit'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { ruleParentsOf } from '@/domain/models/app/tables/business-rule-parents-service'
import type { DatabaseError } from '@/domain/errors'
import type { App } from '@/domain/models/app'

/**
 * `body` as one transaction, joining the enclosing one when there is one.
 * `author` is whose write it is (`RecordWriteUnit`).
 */
export const asOneWrite = <A, E, R>(
  author: string,
  body: Effect.Effect<A, E, R>
): Effect.Effect<A, E | DatabaseError, R | RecordWriteUnit> =>
  Effect.gen(function* () {
    if (yield* insideWriteUnit) return yield* body
    return yield* Effect.flatMap(RecordWriteUnit, (unit) => unit.inOneTransaction(author, body))
  }).pipe(Effect.withSpan('tables.as-one-write'))

/**
 * A write of `tableName`, its rules' judgement included. When a rule reads a
 * parent record, both are one transaction, so the parent the rule gate holds
 * (`business-rule-gate.ts`) stays as it was judged until the write commits. A
 * table whose rules read no parent keeps the transaction its write opens.
 * `author` is whom the record is written as.
 */
export const judgedAsOneWrite =
  (app: App, tableName: string, author: string) =>
  <A, E, R>(
    write: Effect.Effect<A, E, R>
  ): Effect.Effect<A, E | DatabaseError, R | RecordWriteUnit> =>
    (ruleParentsOf(app, tableName).length === 0 ? write : asOneWrite(author, write)).pipe(
      Effect.withSpan('tables.judged-as-one-write', { attributes: { tableName } })
    )
