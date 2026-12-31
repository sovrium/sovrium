/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { actionKey } from '../shared'
import { readingCallerOncePerRun } from './run-caller-facts'
import type { ActionHandler } from '../shared'
import type { App } from '@/domain/models/app'

/**
 * A step that reads or writes a table this version serves only through the
 * records API and the page components: one whose rows live in an outside
 * database. `sovrium validate` refuses a step naming such a table in the
 * config; this refuses the one that names it only when it runs (a template,
 * a code step's `context.actions.*`), before anything reaches a database, so
 * neither the run, the operators' failure email nor any answer carries a
 * database's words.
 */

/** The refusal of a step naming `table`, word for word. */
export const outsideTableStepRefusal = (table: string): string =>
  `table '${table}' reads its rows from an outside database, which this step cannot reach`

/** The refusal of a step naming its table as anything but text: a list, a number, an object. */
export const tableNotTextRefusal = "the step's table is not text"

/** Where a step's props name a table: keys, with `[]` standing for every item of a list. */
type TablePath = readonly string[]

/** A step naming its table under `table`, the most common place. */
const AT_TABLE: readonly TablePath[] = [['table']]

/**
 * Where each step names a table of the app, when it is not `table`: the one
 * list the check reads. A file reference (`{ record: { table } }`) and an
 * `attachTo` are not here: they name an attachment field, which no outside
 * table declares, and are refused, naming the table, where they are read.
 */
const TABLE_PATHS: ReadonlyMap<string, readonly TablePath[]> = new Map([
  [
    'approval/request',
    [
      ['record', 'table'],
      ['tables', 'names', '[]'],
    ],
  ],
  ['app/seed', [['tables', '[]']]],
  ['notification/create', [['source', 'table']]],
])

/** Every value `path` reaches in `value`, a list's items each for a `[]`. */
const valuesAt = (value: unknown, path: TablePath): readonly unknown[] => {
  const [head, ...rest] = path
  if (head === undefined) return [value]
  if (head === '[]')
    return Array.isArray(value) ? value.flatMap((item) => valuesAt(item, rest)) : []
  return isRecord(value) ? valuesAt(value[head], rest) : []
}

/**
 * Why `action` may not run against `app`: a table it names is not text, or
 * lives in an outside database. `undefined` when it names only the app's own
 * tables, or none.
 */
export const stepTableRefusal = (
  app: App,
  action: Readonly<Record<string, unknown>>
): string | undefined => {
  const key = actionKey(String(action['type'] ?? ''), action['operator'] as string | undefined)
  const named = (TABLE_PATHS.get(key) ?? AT_TABLE)
    .flatMap((path) => valuesAt(action['props'], path))
    .filter((value) => value !== undefined && value !== null)
  if (named.some((value) => typeof value !== 'string')) return tableNotTextRefusal
  const outside = named.find((name) =>
    (app.tables ?? []).some((candidate) => candidate.name === name && isOutsideTable(candidate))
  )
  return outside === undefined ? undefined : outsideTableStepRefusal(String(outside))
}

/** `handler`, refusing first a step whose rendered props name a table it may not reach. */
export const refusingOutsideTables =
  (handler: ActionHandler): ActionHandler =>
  (action, app, automation, runContext) => {
    const refusal = stepTableRefusal(app, action)
    return refusal === undefined
      ? handler(action, app, automation, runContext)
      : Effect.succeed({ status: 'failure', error: refusal, retryable: false })
  }

/**
 * `handler`, refusing a step whose rendered `table` names an outside table of
 * the app, and reading the run's caller once per run (`run-caller-facts.ts`).
 */
export const servingOwnTablesOnly = (handler: ActionHandler): ActionHandler =>
  refusingOutsideTables(readingCallerOncePerRun(handler))
