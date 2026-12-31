/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { BusinessRuleViolationError, DatabaseError } from '@/domain/errors'
import type { FormulaAsk } from '@/domain/models/app/tables/rule-formulas-service'

/**
 * The rows a write will change, as its own transaction reads them, keyed by
 * record id — except an upsert's, keyed by the position of the upsert row: the
 * record a row matched under its position (`'0'`, `'1'`…), and a row that
 * matches no record — it will be created — as the row it creates, under
 * {@link upsertCreateKey}. For an update or a delete a row that is missing or
 * in the trash is absent; for a restore only the rows in the trash are
 * present, as they will stand restored. An absent row is the write's to
 * answer.
 */
export type JudgedRows = ReadonlyMap<string, Readonly<Record<string, unknown>>>

/**
 * The key an upsert hands the judge a row it will CREATE under: its position,
 * marked so it is never read as the record a row matched.
 */
export const upsertCreateKey = (index: number): string => `create:${index}`

/**
 * A table's business rules, ready to judge a write on the rows it changes.
 *
 * The repository calls it INSIDE the write's transaction, right after it read
 * those rows — on PostgreSQL behind a per-record lock every judged write of the
 * record takes, on SQLite inside a transaction that runs alone — so two writes
 * to one record are judged one after the other, the second on what the first
 * left. A refusal is returned, the repository throws it, and the transaction
 * rolls back with nothing written.
 *
 * Synchronous and pure: whatever else the rules read was read before, and the
 * formulas they read are worked out for it ({@link InTransactionRuleJudge.formulas}),
 * so the judgement issues no statement of its own. The parents a rule reads through a
 * relationship were read in the enclosing write unit, held as they stood then;
 * a row that names another parent by now (another write moved it) answers a
 * conflict (a `DatabaseError` carrying SQLSTATE `40001`, answered `409`), for
 * its new parent was neither held nor read.
 */
export interface InTransactionRuleJudge {
  (
    rows: JudgedRows,
    worked?: WorkedFormulas
  ): Readonly<BusinessRuleViolationError | DatabaseError> | undefined
  /**
   * The formulas the rules read, to work out on the rows as the write leaves
   * them: the repository works them out in the transaction, and hands the
   * answer to the judgement. Absent when no rule reads a formula.
   */
  readonly formulas?: (rows: JudgedRows) => FormulaAsk | undefined
}

/** The formulas of a {@link FormulaAsk}, worked out: one row of values per row asked, in order. */
export type WorkedFormulas = readonly Readonly<Record<string, unknown>>[]

/** What a judge answers: the refusal of the write, or `undefined` to let it through. */
type Judgement = ReturnType<InTransactionRuleJudge>

/** `judge`, handed the formulas `formulas` asks for, worked out in the write's transaction. */
export const judgeReadingFormulas = (
  judge: (rows: JudgedRows, worked: WorkedFormulas | undefined) => Judgement,
  formulas: InTransactionRuleJudge['formulas']
): InTransactionRuleJudge =>
  Object.assign(
    (rows: JudgedRows, worked?: WorkedFormulas): Judgement => judge(rows, worked),
    formulas === undefined ? {} : { formulas }
  )

/**
 * An upsert's judge: the table's rules ({@link InTransactionRuleJudge}), and
 * the judgement its read made of each row against the records it matched,
 * made again on a record that read did not see. A row that matched no record
 * when its masked fields were judged, and matches one inside the transaction
 * (another write created it meanwhile), would be written unjudged: that answers
 * a conflict (a `DatabaseError` carrying SQLSTATE `40001`, answered `409`), and
 * the upsert sent again judges the row against that record.
 */
export type UpsertRuleJudge = InTransactionRuleJudge

/**
 * The values an update adds to its own change once its transaction has read
 * the row it replaces: on SQLite, the AI first drafts the PostgreSQL trigger
 * would compute, judged against that row (`undefined` before a missing row).
 * Pure and synchronous, like the judge: it issues no statement.
 */
export type InTransactionDrafts = (
  row: Readonly<Record<string, unknown>> | undefined
) => Readonly<Record<string, unknown>>
