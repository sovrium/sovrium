/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { judgeReadingFormulas } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  UpsertMatchRepository,
  type UpsertMatchDatabaseError,
} from '@/application/ports/repositories/tables/upsert-match-repository'
import { DatabaseError } from '@/domain/errors'
import {
  maskedFieldNamesFor,
  withoutWriterMaskedEchoes,
  writerMaskedEdits,
} from '@/domain/models/app/tables/field-read-filter-service'
import { checkedWriteRows, writerMaskedChange } from './record-write-values'
import type { LinkReader } from './linked-row-visibility'
import type { BatchScope } from './record-batch-steps'
import type { UpsertRuleJudge } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { DataProtectionBlockedError } from '@/domain/errors/data-protection-blocked-error'

type Row = Readonly<Record<string, unknown>>

/** What judging an upsert's rows against the records they merge onto reads. */
type UpsertEchoScope = BatchScope & {
  readonly recordsData: readonly Row[]
  readonly fieldsToMergeOn: readonly string[]
  readonly hiddenIds?: readonly string[]
  readonly linkReader?: LinkReader
}

/** `row`, less every field one of `judged` (the row against each matched record) left out. */
const keptEverywhere = (row: Row, judged: readonly Row[]): Row =>
  Object.fromEntries(
    Object.entries(row).filter(([field]) => judged.every((fields) => field in fields))
  )

/** An upsert's rows as its read judged them, and what to judge again inside its write. */
export interface UpsertMaskJudgement {
  readonly rows: readonly Row[]
  /**
   * Each row that sends a field its writer reads masked, by position: the ids
   * of the records it was judged against (none for a row that matched nothing).
   */
  readonly judgedAgainst: ReadonlyMap<number, ReadonlySet<string>>
}

/** One row as its writer meant it against what it matched, and the records it was judged against. */
interface JudgedRow {
  readonly row: Row
  readonly against: ReadonlySet<string> | undefined
}

/** One row sending a field its writer reads masked, judged against every record it matches. */
const judgedRow = (
  input: UpsertEchoScope,
  row: Row
): Effect.Effect<
  JudgedRow,
  DataProtectionBlockedError | DatabaseError | UpsertMatchDatabaseError,
  TableRepository | UpsertMatchRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const matches = yield* UpsertMatchRepository
    const ids = yield* matches.matchingIds({
      tableName: input.tableName,
      fields: row,
      fieldsToMergeOn: input.fieldsToMergeOn,
    })
    const repo = yield* TableRepository
    const hidden = new Set(input.hiddenIds ?? [])
    const visible = ids.filter((id) => !hidden.has(id))
    const write = {
      ...{ app: input.app, tableName: input.tableName, userRole: input.linkReader?.role },
      ...{ userGroups: input.userGroups ?? [], fields: row },
    }
    const judged = yield* Effect.forEach(visible, (id) =>
      Effect.flatMap(repo.getRecord(input.session, input.tableName, id), (stored) =>
        writerMaskedChange(write, stored ?? undefined)
      )
    )
    return { row: keptEverywhere(row, judged), against: new Set(visible.map(String)) }
  })

/**
 * An upsert's rows (and an import that overwrites a matched record), as an
 * update's are judged against the record it writes: a masked field sent back
 * as the writer reads it is left out, so the stored value is kept, and one
 * she edited from its masked text refuses the whole write with 400, naming the
 * field, before any row is written. A row that matches nothing is a create,
 * and keeps what it sends. The matched records are read only when a row sends
 * a field the writer reads masked. The read runs before the write's
 * transaction, so what it judged is answered with the rows, for the write to
 * judge again ({@link maskJudgeAtWrite}).
 */
export const withoutUpsertMaskedEchoes = (
  input: UpsertEchoScope
): Effect.Effect<
  UpsertMaskJudgement,
  DataProtectionBlockedError | DatabaseError | UpsertMatchDatabaseError,
  TableRepository | UpsertMatchRepository | OrganizationBoundary
> => {
  const role = input.linkReader?.role
  const masked =
    role === undefined
      ? new Set<string>()
      : maskedFieldNamesFor(input.app, input.tableName, [{ role, groups: input.userGroups ?? [] }])
  const touches = (row: Row) => Object.keys(row).some((field) => masked.has(field))
  if (!input.recordsData.some(touches)) {
    return Effect.succeed({ rows: input.recordsData, judgedAgainst: new Map() })
  }
  return Effect.forEach(input.recordsData, (row) =>
    touches(row) ? judgedRow(input, row) : Effect.succeed<JudgedRow>({ row, against: undefined })
  ).pipe(
    Effect.map((judged) => ({
      rows: judged.map(({ row }) => row),
      judgedAgainst: new Map(
        judged.flatMap(({ against }, index) => (against === undefined ? [] : [[index, against]]))
      ),
    })),
    Effect.withSpan('tables.upsert-masked-echoes', { attributes: { tableName: input.tableName } })
  )
}

/**
 * An upsert's rows as it writes them: masked echoes left out
 * ({@link withoutUpsertMaskedEchoes}), each value checked
 * (`checkedWriteRows`), and the masked-field judgement to make again inside
 * the write ({@link maskJudgeAtWrite}).
 */
export const upsertRowsAsWritten = (input: UpsertEchoScope) =>
  withoutUpsertMaskedEchoes(input).pipe(
    Effect.flatMap((echoes) =>
      Effect.map(checkedWriteRows(input.app, input.tableName, echoes.rows), (rows) => ({
        rows,
        maskJudge: maskJudgeAtWrite(input, echoes),
      }))
    ),
    Effect.withSpan('tables.upsert-rows-as-written', {
      attributes: { tableName: input.tableName },
    })
  )

/** The table's rules and the masked-field judgement, judged in turn: the first refusal answers. */
export const bothJudges = (
  rules: UpsertRuleJudge | undefined,
  masked: UpsertRuleJudge | undefined
): UpsertRuleJudge | undefined => {
  if (rules === undefined || masked === undefined) return rules ?? masked
  return judgeReadingFormulas((rows, worked) => rules(rows, worked) ?? masked(rows), rules.formulas)
}

/** The conflict a row answers when a record its read never judged it against appeared meanwhile. */
const judgedTooEarly = (tableName: string): Readonly<DatabaseError> =>
  new DatabaseError(
    `A record of ${tableName} an upsert row matches was written while the upsert was judged`,
    { code: '40001' }
  )

/**
 * The upsert's masked-field judgement made again inside its transaction, on
 * the record each row matches there: a row matching a record its read did not
 * judge it against (none, for a row that matched nothing; another write
 * created or moved it meanwhile) whose masked fields that judgement would have
 * left out or refused answers a conflict, so nothing is written and the upsert
 * sent again judges the row against that record. `undefined` when no row sends
 * a field its writer reads masked.
 */
export const maskJudgeAtWrite = (
  input: Pick<UpsertEchoScope, 'app' | 'tableName' | 'userGroups' | 'linkReader'>,
  judgement: UpsertMaskJudgement
): UpsertRuleJudge | undefined => {
  if (judgement.judgedAgainst.size === 0) return undefined
  const writer = {
    app: input.app,
    tableName: input.tableName,
    userRole: input.linkReader?.role,
    userGroups: input.userGroups ?? [],
  }
  const changedBy = (fields: Row, stored: Row) =>
    writerMaskedEdits({ ...writer, fields }, stored).length > 0 ||
    Object.keys(withoutWriterMaskedEchoes({ ...writer, fields }, stored)).length <
      Object.keys(fields).length
  return (rows) => {
    const unjudged = [...rows].find(([key, stored]) => {
      const against = /^\d+$/.test(key) ? judgement.judgedAgainst.get(Number(key)) : undefined
      const fields = judgement.rows[Number(key)]
      return (
        against !== undefined &&
        fields !== undefined &&
        !against.has(String(stored['id'])) &&
        changedBy(fields, stored)
      )
    })
    return unjudged === undefined ? undefined : judgedTooEarly(input.tableName)
  }
}
