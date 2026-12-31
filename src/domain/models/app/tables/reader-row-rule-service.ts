/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A table's row-level read rule, as it applies to ONE reader — the question
 * every server-side read of rows asks before a row reaches a reader.
 *
 * A read of many rows asks it of the database, with the records list's own
 * projection (`rowReadClauseOf`); a single record a page already holds is
 * judged in memory. This says, in one place, which of the three answers a
 * reader gets, so a list, a search, a select's options, a sidebar, a hosted
 * form's choices and a single record cannot each grow their own:
 *
 *  - `all`   — nothing to check: the table declares no read rule, or the reader
 *              is unrestricted (the records API lets an admin read every row);
 *  - `none`  — no row is admitted: an anonymous reader under a rule that names
 *              the signed-in person, which cannot be evaluated without one —
 *              the records API answers her the same, through the signed-out
 *              context (`signedOutContext`) in which no `$currentUser` value
 *              resolves and such a rule matches no row, in SQL and in memory;
 *  - `check` — evaluate each row against the reader's context, loaded once
 *              per read by the caller (`loadCurrentUserContext`: her
 *              assignments for the `scopeTables` the rule names, and the ids
 *              each `contains` or relationship leaf admits — a Promise on a
 *              page, an Effect in a use-case).
 *
 * An anonymous reader is judged by the same rule as anyone else (a rule naming
 * no one — `status = published` — applies to her as written); only a rule that
 * names `$currentUser` refuses her outright.
 */

import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import {
  assignmentScopeKeysOfRule,
  evaluateRecordAgainstPredicate,
  rowRuleNamesCurrentUser,
  type ReaderFacts,
} from './row-level-evaluator-service'
import { withHeldFields, type HeldFieldsTable } from './row-rule-held-fields-service'
import { readStoredValues } from './stored-value-service'
import type { RowLevelWhen } from './permissions'
import type { RuledApp } from './plain-comparison-service'

type RecordRow = Readonly<Record<string, unknown>>

/** Who reads: the signed-in person, or `undefined` for a visitor with no session. */
export interface RowRuleReader {
  readonly userId: string
  readonly role: string
  readonly email?: string | undefined
  readonly isUnrestricted?: boolean | undefined
}

/** The read rule of a table, as far as one reader is concerned. */
export type ReaderRowRule =
  | { readonly kind: 'all' }
  | { readonly kind: 'none' }
  | {
      readonly kind: 'check'
      /** The `$currentUser.assignments` keys the rule reads (`<table>` or `<table>.<role>`). */
      readonly scopeTables: readonly string[]
      /** Is this row admitted, given the reader's loaded context? */
      readonly admits: (record: RecordRow, context: ReaderFacts) => boolean
    }

/** The minimal table shape the rule is read from. */
export interface RowRuleTable extends HeldFieldsTable {
  readonly rowLevelPermissions?:
    { readonly read?: { readonly when?: RowLevelWhen | undefined } | undefined } | undefined
}

/**
 * The `$currentUser.assignments.<table>` scopes a rule reads, in both the typed
 * and the string-template spelling, across every condition of a group — each as
 * its assignments key (`assignmentScopeKey`: `<table>` or `<table>.<role>`).
 */
export function scopeTablesOfRule(predicate: RowLevelWhen): readonly string[] {
  return assignmentScopeKeysOfRule(predicate)
}

/**
 * What a reader is evaluated by, her assignments loaded and no lookup leaf
 * answered — so a `contains` or relationship leaf admits no row. A rule is read
 * with it once the ruled table is named (`withHeldFields`).
 * For a door that cannot load the full context; one that can loads it instead.
 */
export function readerContextOf(
  reader: RowRuleReader | undefined,
  assignments: ReadonlyMap<string, readonly string[]>
): ReaderFacts {
  return {
    userId: reader?.userId ?? '',
    email: reader?.email,
    role: reader?.role ?? '',
    isUnrestricted: reader?.isUnrestricted === true,
    assignments,
  }
}

/** The records API lets an admin, and an unrestricted account, read every row. */
const readsEveryRow = (reader: RowRuleReader | undefined): boolean =>
  reader !== undefined && (reader.isUnrestricted === true || isAdminRole(reader.role))

/**
 * The read rule of `table` for `reader` — see the module header for the three
 * answers. A link and a worked out field are read through the tables of `app`.
 */
export function readerRowRule(
  table: RowRuleTable | undefined,
  reader: RowRuleReader | undefined,
  app: RuledApp | undefined
): ReaderRowRule {
  const predicate = table?.rowLevelPermissions?.read?.when
  if (!predicate) return { kind: 'all' }
  if (readsEveryRow(reader)) return { kind: 'all' }
  if (reader === undefined && rowRuleNamesCurrentUser(predicate)) return { kind: 'none' }
  const known = withHeldFields({}, table, app)
  return {
    kind: 'check',
    scopeTables: reader === undefined ? [] : [...new Set(scopeTablesOfRule(predicate))],
    // Judged as the records API reads the row: a SQLite `1`/`0` boolean is
    // `true`/`false` before the rule sees it, and a field holding several
    // values is compared by the values it holds.
    admits: (record, context) =>
      evaluateRecordAgainstPredicate(readStoredValues(table, record), predicate, {
        ...context,
        ...known,
      }),
  }
}
