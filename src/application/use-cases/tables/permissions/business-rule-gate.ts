/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE door a record write passes for the table's business rules
 * (`tables[].rules`): every write orchestration — single create, update,
 * delete and restore, batch create, update, delete and restore, upsert — calls it after the
 * caller's permissions were judged and before it writes, so a rule binds
 * every road that converges there: the records API, the native and bulk
 * forms, the CSV import, the MCP tools, the AI chat and the automations.
 *
 * It judges the whole write at once and fails once, listing every rule every
 * row broke: a bulk write is refused whole, nothing written.
 *
 * An update, a delete or a restore is judged twice on the same rules: once on the row as
 * the door read it, for an early answer, and once more INSIDE the write's own
 * transaction, on the row as it stands when the write lands
 * ({@link prepareRuleJudge}). That second judgement is the one that binds: of
 * two writes racing on one record, the second is judged on what the first left.
 *
 * A rule describes data, not the caller (a `$currentUser` value is refused in
 * its config), so it is judged with a bare context — no account lookup.
 *
 * A rule may read a formula of the record: it is worked out by the database on
 * the row as the write leaves it, before each judgement
 * (`rule-formulas-service.ts`).
 *
 * A rule may read a parent record (`invoice.status` on a line). The write names
 * its parents, and the gate HOLDS them before it reads them: nobody changes one
 * until this write committed or was refused, and one being changed is waited
 * for, then read as that change left it. Two writes at once, the line and its
 * invoice, are therefore judged one after the other. Each write road runs the
 * gate and the write as one transaction for it (`judgedAsOneWrite`).
 *
 * `sovrium seed` writes BELOW this door (it calls the write programs
 * directly), and is the only writer the rules do not bind.
 */

import { Effect } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { judgeReadingFormulas } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import {
  BusinessRuleViolationError,
  DatabaseError,
  type BusinessRuleViolation,
} from '@/domain/errors'
import { defaultLanguageTranslator } from '@/domain/models/app/languages/translation-resolver'
import {
  everyParentHeld,
  parentsNamedBy,
  ruleParentsOf,
  type NamedParents,
  type RuleParent,
} from '@/domain/models/app/tables/business-rule-parents-service'
import {
  bareRuleContext,
  lockedFieldWriteViolations,
  ruleViolations,
  ruleWhensOf,
  rulesNeedLookups,
  rulesOf,
  tableDeclaresRules,
} from '@/domain/models/app/tables/business-rule-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import {
  formulaAskOf,
  ruledFormulasOf,
  withFormulas,
} from '@/domain/models/app/tables/rule-formulas-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { rowRuleScopeOf, withWhenMatches } from './row-rule-chain-matches'
import { withFormulasWorkedOut } from './rule-formulas-worked-out'
import type {
  InTransactionRuleJudge,
  JudgedRows,
} from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

type StoredRow = Readonly<Record<string, unknown>>

/**
 * One row of a write, as the rules judge it. A `restore` is judged as an
 * update that changes no field, on the trashed row as it will stand restored
 * (`rowAsRestored`, `business-rule-service.ts`).
 */
export interface RuleWrite {
  readonly op: 'create' | 'update' | 'delete' | 'restore'
  /** The row as it stands; a write to a row that could not be read is left to the write. */
  readonly existing?: StoredRow
  /** The fields the write sends (none for a delete). */
  readonly change: StoredRow
  /** The formulas the rules read, worked out on the row as the write leaves it. */
  readonly formulas?: StoredRow
  /** Whether the change's many-to-many lists are the whole set to keep, not links to add. */
  readonly replacesLinks?: boolean
  /** Position of the row in a bulk write, reported with its violations. */
  readonly index?: number
  /** Id of the row in a bulk write, reported with its violations. */
  readonly recordId?: string
}

/** A write to judge: the table, the writer, and each row. */
export interface BusinessRuleGateInput {
  readonly app: App
  readonly tableName: string
  /** Who writes: the creator a created row is stamped with. */
  readonly userId: string
  /**
   * The writer's role, read against `exemptRoles` and, with `userGroups`, to
   * keep a refusal from naming a field she may not read; absent for a write no
   * person made.
   */
  readonly userRole?: string
  readonly userGroups?: readonly string[]
  readonly writes: readonly RuleWrite[]
}

/**
 * A rule's message as its reader is told it: a `$t:` key translated in the
 * app's default language (`sovrium validate` refuses one missing a language),
 * as every other `$t:` text of a surface addressed to no reader in particular.
 */
const ruleMessageOf = (app: App, written: string) => {
  const message = defaultLanguageTranslator(app.languages)(written)
  return message === written ? { message } : { message, written }
}

/**
 * A violation as its writer is told it: without `field` when she may not read
 * that field, as the `_locks` block never names one. A write no person made
 * keeps it.
 */
const toldTo = (input: Omit<BusinessRuleGateInput, 'writes'>) => {
  if (input.userRole === undefined) return (violation: BusinessRuleViolation) => violation
  const caller = { role: input.userRole, groups: [...(input.userGroups ?? [])] }
  return (violation: BusinessRuleViolation): BusinessRuleViolation => {
    if (violation.field === undefined) return violation
    if (isFieldReadableByCaller(input.app, input.tableName, caller, violation.field)) {
      return violation
    }
    const { field: _hidden, ...rest } = violation
    return rest
  }
}

/** The table and the writer a judgement is made for: everything but the rows. */
export type RuleJudgeScope = Omit<BusinessRuleGateInput, 'writes'>

/** Every rule every row of `writes` breaks, as its writer is told it; `undefined` when none. */
const refusalOf = (
  input: RuleJudgeScope,
  ctx: Parameters<typeof ruleViolations>[3]['ctx'],
  writes: readonly RuleWrite[],
  judge: (write: RuleWrite) => ReturnType<typeof ruleViolations> = (write) =>
    ruleViolations(
      input.app,
      input.tableName,
      { role: input.userRole },
      {
        op: write.op,
        existing: write.existing ?? {},
        change: write.change,
        ...(write.formulas === undefined ? {} : { formulas: write.formulas }),
        ...(write.replacesLinks === undefined ? {} : { replacesLinks: write.replacesLinks }),
        ctx,
      }
    )
): Readonly<BusinessRuleViolationError> | undefined => {
  const { app, tableName } = input
  const told = toldTo(input)
  const violations: readonly BusinessRuleViolation[] = writes.flatMap((write) => {
    if (write.op !== 'create' && write.existing === undefined) return []
    const judged = judge(write)
    return judged.map(told).map((violation) => ({
      ...violation,
      ...ruleMessageOf(app, violation.message),
      ...(write.index === undefined ? {} : { index: write.index }),
      ...(write.recordId === undefined ? {} : { recordId: write.recordId }),
    }))
  })
  return violations.length > 0 ? new BusinessRuleViolationError(tableName, violations) : undefined
}

/** The rule context a judgement of `tableName` reads: the lookups its rules name, read once. */
const ruleContextOf = (input: RuleJudgeScope, among?: NamedParents) =>
  Effect.gen(function* () {
    const table = findTableByName(input.app.tables, input.tableName)
    const bare = bareRuleContext(input.userId, input.userRole)
    if (!rulesNeedLookups(table)) return bare
    const scope = rowRuleScopeOf(table, input.app)
    return yield* withWhenMatches(bare, ruleWhensOf(table), scope, among)
  })

/**
 * Hold every parent `writes` name through `parents`, table by table in one
 * order whoever writes, and answer them. A parent that cannot be held refuses
 * the write: unheld, what a rule reads of it proves nothing.
 */
const holdParents = (
  app: App,
  parents: readonly RuleParent[],
  writes: readonly RuleWrite[]
): Effect.Effect<NamedParents, DatabaseError, DataSourceRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const named = parentsNamedBy(parents, writes)
    const repo = yield* DataSourceRepository
    const tableNames = [...new Set(parents.map((parent) => parent.relatedTable))].toSorted()
    yield* Effect.forEach(
      tableNames,
      (tableName) => {
        const ids = new Set(
          parents
            .filter((parent) => parent.relatedTable === tableName)
            .flatMap((parent) => [...(named.get(parent.relation) ?? [])])
        )
        return ids.size === 0
          ? Effect.void
          : repo.holdRecords({ tables: app.tables, tableName, ids: [...ids].toSorted() })
      },
      { discard: true }
    )
    return named
  }).pipe(
    Effect.mapError(
      (cause) => new DatabaseError('Failed to hold the records a business rule reads', cause)
    )
  )

/** The conflict a write answers when a row of it names another parent since it was judged. */
const parentMovedMeanwhile = (tableName: string): Readonly<DatabaseError> =>
  new DatabaseError(`A record of ${tableName} was moved while a write of it was judged`, {
    code: '40001',
  })

/**
 * Judge the table's rules on `early`, the writes as the door read their rows,
 * and answer them ready to judge again: the judgement a repository runs INSIDE
 * the write's transaction, on the rows as that transaction reads them
 * ({@link InTransactionRuleJudge}). `writesOf` turns those rows into the writes
 * to judge. The parents the rules read are held first, and whatever a lookup
 * leaf reads is read here, once, so the second judgement itself reads nothing;
 * the formulas a rule reads are worked out each time, on the rows judged.
 * `undefined` for a table without rules: nothing to judge, no lock to take.
 */
export const prepareRuleJudge = (
  input: RuleJudgeScope,
  early: readonly RuleWrite[],
  writesOf: (rows: JudgedRows) => readonly RuleWrite[]
): Effect.Effect<
  InTransactionRuleJudge | undefined,
  BusinessRuleViolationError | DatabaseError,
  DataSourceRepository | OrganizationBoundary
> => {
  const { app, tableName } = input
  const table = findTableByName(app.tables, tableName)
  if (rulesOf(table).length === 0) return Effect.undefined
  const parents = ruleParentsOf(app, tableName)
  return Effect.gen(function* () {
    const held = yield* holdParents(app, parents, early)
    const ctx = yield* ruleContextOf(input, held)
    const refused = refusalOf(input, ctx, yield* withFormulasWorkedOut(input, early))
    if (refused !== undefined) return yield* Effect.fail(refused)
    return judgeReadingFormulas(
      (rows, worked) => {
        const writes = withFormulas(table, writesOf(rows), worked)
        return everyParentHeld(parentsNamedBy(parents, writes), held)
          ? refusalOf(input, ctx, writes)
          : parentMovedMeanwhile(tableName)
      },
      ruledFormulasOf(table).length === 0
        ? undefined
        : (rows) => formulaAskOf(table, writesOf(rows), input.userId)
    )
  }).pipe(Effect.withSpan('tables.prepare-rule-judge', { attributes: { tableName } }))
}

/**
 * The refusal colours set by hand meet from the locks of the records they
 * colour, each colour judged as a write of its field (`change` names the
 * coloured fields): the refusal that write would get, or `undefined`.
 */
export const colourLockRefusal = (
  input: RuleJudgeScope,
  writes: readonly RuleWrite[]
): Effect.Effect<
  BusinessRuleViolationError | undefined,
  never,
  DataSourceRepository | OrganizationBoundary
> => {
  const { app, tableName } = input
  if (rulesOf(findTableByName(app.tables, tableName)).length === 0) return Effect.undefined
  return Effect.map(ruleContextOf(input), (ctx) =>
    refusalOf(input, ctx, writes, (write) =>
      lockedFieldWriteViolations(
        app,
        tableName,
        { role: input.userRole },
        {
          existing: write.existing ?? {},
          fields: Object.keys(write.change),
          ctx,
        }
      )
    )
  ).pipe(Effect.withSpan('tables.colour-lock-refusal', { attributes: { tableName } }))
}

/**
 * What the table's rules would refuse of `writes`, told before any is written.
 * No parent is held: one changed meanwhile is for the write's own judgement.
 */
export const foreseenRuleViolations = (
  input: BusinessRuleGateInput
): Effect.Effect<
  readonly BusinessRuleViolation[],
  DatabaseError,
  DataSourceRepository | OrganizationBoundary
> => {
  const { app, tableName, writes } = input
  const foreseen =
    writes.length === 0 || !tableDeclaresRules(app, tableName)
      ? Effect.succeed([])
      : Effect.zipWith(
          ruleContextOf(input, parentsNamedBy(ruleParentsOf(app, tableName), writes)),
          withFormulasWorkedOut(input, writes),
          (ctx, judged) => refusalOf(input, ctx, judged)?.violations ?? []
        )
  return foreseen.pipe(
    Effect.withSpan('tables.foreseen-rule-violations', { attributes: { tableName } })
  )
}

/** One row as a judge reads it: keyed by its id, absent when there is none. */
const judgedRowsOf = (recordId: string, row: StoredRow | null | undefined): JudgedRows =>
  new Map(row === undefined || row === null ? [] : [[recordId, row]])

/**
 * The rules' step of a write of one stored record (an update with the fields it
 * sends, a delete, a restore): the table's rules prepared, judged once on the row `readRow`
 * answers (the early answer), and handed on for the write to judge again
 * inside its transaction. A row `readRow` does not find is left to the write,
 * which answers it. `readRow` runs only for a table with rules.
 */
export const prepareRowOpRuleJudge = <E, R>(
  scope: RuleJudgeScope,
  write: Pick<RuleWrite, 'op' | 'replacesLinks'> & {
    readonly recordId: string
    readonly change?: StoredRow
  },
  readRow: Effect.Effect<StoredRow | null | undefined, E, R>
): Effect.Effect<
  InTransactionRuleJudge | undefined,
  E | BusinessRuleViolationError | DatabaseError,
  R | DataSourceRepository | OrganizationBoundary
> => {
  if (!tableDeclaresRules(scope.app, scope.tableName)) return Effect.undefined
  const writesOf = (rows: JudgedRows): readonly RuleWrite[] => {
    const existing = rows.get(write.recordId)
    const { change = {}, replacesLinks = false } = write
    return existing === undefined ? [] : [{ op: write.op, existing, change, replacesLinks }]
  }
  return readRow.pipe(
    Effect.flatMap((row) =>
      prepareRuleJudge(scope, writesOf(judgedRowsOf(write.recordId, row)), writesOf)
    ),
    Effect.withSpan('tables.prepare-row-op-rule-judge', {
      attributes: { tableName: scope.tableName, op: write.op },
    })
  )
}

/**
 * Refuse the write when one of its rows breaks one of the table's rules, with
 * {@link BusinessRuleViolationError} listing every violation. Free for a table
 * without rules.
 */
export const authorizeBusinessRules = (
  input: BusinessRuleGateInput
): Effect.Effect<
  void,
  BusinessRuleViolationError | DatabaseError,
  DataSourceRepository | OrganizationBoundary
> => {
  if (input.writes.length === 0) return Effect.void
  return prepareRuleJudge(input, input.writes, () => []).pipe(
    Effect.asVoid,
    Effect.withSpan('tables.authorize-business-rules', {
      attributes: { tableName: input.tableName },
    })
  )
}
