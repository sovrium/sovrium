/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a migration does with a table some of whose records it may not see.
 *
 * On PostgreSQL a row-level security policy, set by hand, can hide records from
 * the database user the app runs as: the owner of a table too, once the table
 * has FORCE ROW LEVEL SECURITY. A read then answers without them and says
 * nothing: a filled column reads as empty, a filled table as one with no
 * record, and the copy a rebuild makes leaves them behind.
 *
 * So a start that would copy such a table, or remove a field or a table
 * because it reads as empty, stops with nothing changed. An edit that does
 * neither goes on: an ALTER reaches every record, a hidden one included.
 *
 * Each message gives the steps in the order that serves no hidden record: the
 * app is stopped while the policy does not apply, `sovrium migrate` makes the
 * change, and the app starts once the policy applies again. A copied table is a
 * new one, with row-level security off and no policy.
 *
 * PostgreSQL itself is asked whether a policy applies to this user, in one
 * read of its catalog, made only when a copy or a removal is planned.
 */

import { Effect } from 'effect'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { planColumnChanges, type ColumnChangeInputs } from './column-change-plan'
import type { LeavingReason } from './leaving-columns'
import type { Table } from '@/domain/models/app/tables'

/** Whether a policy can hide records of `relation` from the database user of `tx`. */
export const mayHideRows = (
  tx: TransactionLike,
  relation: string
): Effect.Effect<boolean, SQLExecutionError> =>
  tx.dialect === 'sqlite'
    ? Effect.succeed(false)
    : executeSQL(
        tx,
        'SELECT row_security_active(c.oid) AS active FROM pg_class c WHERE c.relname = $1 AND pg_table_is_visible(c.oid)',
        [relation]
      ).pipe(
        Effect.map(
          (rows) => (rows[0] as { readonly active?: unknown } | undefined)?.active === true
        )
      )

/** One table of the config, as a migration found it. */
type TableParams = Pick<ColumnChangeInputs, 'table' | 'previousSchema' | 'tablePrimaryKeyTypes'> & {
  readonly tx: TransactionLike
  /** The relation holding the rows today. */
  readonly source: string
}

const CAN_HIDE =
  'has a row-level security policy that can hide records from the database user the app runs as'

/** The steps that let one migration see every record, the app serving none of them. */
const MIGRATE_SEEING_ALL = (relation: string): string =>
  `stop the app, run \`ALTER TABLE "${relation}" NO FORCE ROW LEVEL SECURITY\` on the database, then \`sovrium migrate\``

/** {@link MIGRATE_SEEING_ALL}, the policy back on the table before the app starts. */
const COPY_SEEING_ALL = (before: string, after: string): string =>
  `${MIGRATE_SEEING_ALL(before)}. The copy has row-level security off and no policy: run \`ALTER TABLE "${after}" ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY\` and create the policy again. Then start the app.`

const FORCE_AGAIN = (relation: string): string =>
  `run \`ALTER TABLE "${relation}" FORCE ROW LEVEL SECURITY\``

/**
 * The name of the relation outside the migration, which a person types: a start
 * that renames the table too stops, and its rename is undone.
 */
const relationBefore = ({ table, source, previousSchema }: TableParams): string => {
  const recorded = (previousSchema?.tables ?? []) as readonly Table[]
  const previous =
    recorded.find((candidate) => candidate.name === table.name) ??
    recorded.find((candidate) => candidate.id === table.id)
  return previous === undefined ? source : getPhysicalTableName(previous)
}

/** Why a table is not copied. */
const copyRefusal = (params: TableParams): string =>
  `Table '${params.table.name}' ${CAN_HIDE}. This edit copies the table, and the records it cannot see would be left behind. Nothing has been changed. To copy every record, ${COPY_SEEING_ALL(relationBefore(params), getPhysicalTableName(params.table))}`

/** Why a field is not removed. */
const removalRefusal = (params: TableParams, columns: readonly string[]): string => {
  const names = columns.map((column) => `\`${column}\``).join(', ')
  return `Table '${params.table.name}' ${CAN_HIDE}, so the start cannot tell whether removing ${names} would delete values. Nothing has been changed. To let it see every record, ${MIGRATE_SEEING_ALL(relationBefore(params))}, then ${FORCE_AGAIN(getPhysicalTableName(params.table))}, and start the app. To remove ${names} whatever the records hold, set allowDestructive: true on the table.`
}

/** What the start says when it leaves aside a correction that would copy the table. */
export const uncopiedTableWarning = (params: TableParams): string =>
  `Table '${params.table.name}' needs a correction that would copy it, so the table is left as it is: it ${CAN_HIDE}, and the records it cannot see would be left behind. Until then the correction is not made. To have it made, ${COPY_SEEING_ALL(relationBefore(params), getPhysicalTableName(params.table))}`

/** Why a table the config no longer declares is not dropped, though it reads as empty. */
export const unseenTableDropRefusal = (relation: string, consent: string): string =>
  `Refusing to drop table ${relation}: the config no longer declares it, and it ${CAN_HIDE}, so the start cannot tell that it holds no record. Nothing has been changed. Keep the table in the config; or, to let the start see every record, ${MIGRATE_SEEING_ALL(relation)}, which drops the table if it holds none, and if it is refused ${FORCE_AGAIN(relation)} before the app starts; or ${consent}`

/** Why links are not copied out of the link table several fields share. */
export const unseenLinksRefusal = (relation: string): string =>
  `The link table ${relation} ${CAN_HIDE}. Each of its fields gets a link table of its own, and the links it cannot see would be left behind. Nothing has been changed. To copy every link, ${MIGRATE_SEEING_ALL(relation)}. The new link tables have row-level security off and no policy: turn it on, with FORCE, and create the policy again on each of them. Then start the app.`

/**
 * Stop a migration, as a removal nobody allowed stops it: thrown, so that the
 * dry run reports the sentence as the refusal it is.
 */
const stop = (message: string): Effect.Effect<never> => Effect.die(new Error(message))

/** Stop before a copy of a table that may hide records. */
export const refuseUnseenCopy = (params: TableParams): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (!(yield* mayHideRows(params.tx, params.source))) return
    return yield* stop(copyRefusal(params))
  })

/**
 * Whether the migration takes the column away, and with it what records hold in
 * it. A column no field claims goes with an edit of its table only.
 */
const goes = (reason: LeavingReason | undefined, untouched: boolean): boolean => {
  if (reason?.kind === 'unclaimed') return !untouched
  if (reason?.kind === 'left-behind') return reason.takenOver === true
  return reason !== undefined && reason.kind !== 'recomputed'
}

/**
 * Stop before an edit removes a column of a table that may hide records, unless
 * the table allows it: what the column holds is then let go, seen or not.
 */
export const refuseUnseenRemovals = (
  params: TableParams & Pick<ColumnChangeInputs, 'existingColumns' | 'untouched'>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, source } = params
    if (tx.dialect === 'sqlite' || table.allowDestructive === true) return
    const { columnsToDrop, leaving } = planColumnChanges({ ...params, physicalTableName: source })
    const removed = columnsToDrop.filter((column) =>
      goes(leaving.get(column), params.untouched === true)
    )
    if (removed.length === 0 || !(yield* mayHideRows(tx, source))) return
    return yield* stop(removalRefusal(params, removed))
  })
