/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a change would delete, change in bulk or shut out when its automations
 * run: a step of an automation it adds or changes, wherever it runs (in a
 * loop, a branch, a reusable action, an automation it calls).
 *
 * - **Deleting**: records (`record/delete`, `record/batchDelete`), the app's
 *   records a seed replaces (`app/seed`), stored files for good
 *   (`file/delete`), the state a run keeps (`state/delete`), and an instance
 *   removed, restored from a backup, rolled back, or its earlier engine
 *   versions pruned.
 * - **Changing in bulk**: `record/update` or `record/upsert` given a filter,
 *   `record/batchUpdate`, `record/batchUpsert`.
 * - **Shutting out**: banning a user (`auth/banUser`), revoking an access
 *   (`auth/revokeAccess`), deleting a connected application
 *   (`auth/deleteOAuthClient`).
 *
 * Writing such an automation loses nothing at once, but each run may, so it
 * is counted where it can be: the records of its table matching its `equals`
 * conditions. Any other condition, one filled in when it runs, a table filled
 * from the run, or any other kind makes the count unknown. A step that
 * changes one record is not read here.
 */

import {
  appStepsOf,
  changedAutomations,
  equalsOf,
  labelOf,
  propsOf,
  stepsOf,
  type SentWhere,
} from './outside-sending-service'
import { stepPairOf } from './step-reach-service'

/** What a step does to what it reaches: deletes it, changes it in bulk, or shuts it out. */
export type RunEffect = 'delete' | 'change' | 'ban'

/** One step deleting, changing in bulk or shutting out when its automation runs. */
export interface RunDeletion {
  /** The automation's stored name. */
  readonly automation: string
  /** What the step does. */
  readonly does: RunEffect
  /** What it reaches: records of a table, or anything else, by name. */
  readonly deletes: 'records' | 'other'
  /** The stored table whose records it reaches; `undefined` when none can be read. */
  readonly table: string | undefined
  /** How the person names what it reaches: "Invoices", "stored files, for good". */
  readonly label: string
  /** The conditions selecting them; `undefined` when they cannot be counted. */
  readonly where: readonly SentWhere[] | undefined
}

type Node = Readonly<Record<string, unknown>>

/** The steps that reach records of a table, by what they do to them. */
const ON_RECORDS: Readonly<Record<string, RunEffect>> = {
  'record/delete': 'delete',
  'record/batchDelete': 'delete',
  'record/batchUpdate': 'change',
  'record/batchUpsert': 'change',
}

/** The steps that change one record, or every record their filter selects when given one. */
const ON_RECORDS_WITH_FILTER: ReadonlySet<string> = new Set(['record/update', 'record/upsert'])

/** The other steps that delete or shut out, by what they do and how the person names it. */
const OTHERWISE: Readonly<Record<string, readonly [RunEffect, string]>> = {
  'app/seed': ['delete', "the app's records a seed replaces"],
  'file/delete': ['delete', 'stored files, for good'],
  'state/delete': ['delete', 'the state its runs keep'],
  'instance/remove': ['delete', 'an instance and its data'],
  'instance/restore': ['delete', "an instance's data, replaced by a backup"],
  'instance/rollback': ['delete', 'an instance, rolled back to an earlier version'],
  'instance/enginePrune': ['delete', "an instance's earlier engine versions"],
  'auth/banUser': ['ban', 'ban an account'],
  'auth/revokeAccess': ['ban', "revoke an account's access"],
  'auth/deleteOAuthClient': ['ban', 'delete a connected application and its access'],
}

/** The stored table a step names, unless it is filled from the run. */
const tableOf = (props: Node): string | undefined => {
  const { table } = props
  return typeof table === 'string' && table !== '' && !table.includes('{{') ? table : undefined
}

/** What one step deletes, changes in bulk or shuts out; nothing for any other step. */
const effectOf = (app: unknown, automation: string, step: Node): readonly RunDeletion[] => {
  const pair = stepPairOf(step)
  const props = propsOf(step)
  const other = OTHERWISE[pair]
  if (other !== undefined)
    return [
      {
        automation,
        does: other[0],
        deletes: 'other',
        table: undefined,
        label: other[1],
        where: undefined,
      },
    ]
  const filtered = ON_RECORDS_WITH_FILTER.has(pair) && 'filter' in props
  const does = filtered ? 'change' : ON_RECORDS[pair]
  if (does === undefined) return []
  // A batch changes the records it is given, which nobody can count now.
  const table = does === 'change' && !filtered ? undefined : tableOf(props)
  return [
    {
      automation,
      does,
      deletes: 'records',
      table,
      label: table === undefined ? 'the records it is given' : labelOf(app, table),
      where: table === undefined ? undefined : equalsOf(props['filter']),
    },
  ]
}

/**
 * Every step deleting, changing in bulk or shutting out when it runs that the
 * candidate adds: in an automation that is new, that differs from the one of
 * the same name in `before` (`undefined` when there was no app), or that uses
 * a reusable action that is new or differs.
 */
export const findRunDeletions = (inputs: {
  readonly before: unknown
  readonly candidate: unknown
}): readonly RunDeletion[] => {
  const read = appStepsOf(inputs.candidate)
  return changedAutomations(inputs).flatMap(([automation, node]) =>
    (stepsOf(read, node) ?? []).flatMap((step) => effectOf(inputs.candidate, automation, step))
  )
}
