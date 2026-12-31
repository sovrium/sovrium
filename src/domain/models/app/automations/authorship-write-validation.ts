/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * The automation steps that set who made, changed or deleted a record, or when.
 *
 * No request, automation or import writes those values: the engine stamps them
 * itself, and a value a step sends for one of them is never written. Such a
 * config is not refused, since a record step's `data` is a released key and an
 * upgrade must keep starting the app it started before; it is warned about
 * instead, at start and by `sovrium validate`, naming the automation, the step,
 * the table and the fields.
 *
 * Reads every step reachable from an automation's `actions`, through branches
 * and loops. Pure: no I/O, no schema import.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The field types whose values only the engine writes. */
const AUTHORSHIP_FIELD_TYPES: ReadonlySet<string> = new Set([
  'created-by',
  'updated-by',
  'deleted-by',
  'created-at',
  'updated-at',
  'deleted-at',
])

/** The intrinsic columns of the same meaning, present whatever the table declares. */
const INTRINSIC_AUTHORSHIP_COLUMNS: readonly string[] = [
  'created_by',
  'updated_by',
  'deleted_by',
  'created_at',
  'updated_at',
  'deleted_at',
]

/** The app shape this validation reads. */
export interface AppForAuthorshipWriteValidation {
  readonly tables?: ReadonlyArray<{
    readonly name: string
    readonly fields: ReadonlyArray<{ readonly name: string; readonly type: string }>
  }>
  readonly automations?: ReadonlyArray<unknown>
}

/** Every step reachable from `value`, through branches and loops. */
function stepsOf(value: unknown): readonly RawRecord[] {
  if (Array.isArray(value)) return value.flatMap(stepsOf)
  if (!isRecord(value)) return []
  const props = isRecord(value['props']) ? value['props'] : {}
  const nested = [value['actions'], value['paths'], props['actions'], props['paths']].flatMap(
    stepsOf
  )
  return [value, ...nested]
}

/** The field names a record step sets, in its `data` (or `fields`). */
const writtenNamesOf = (props: RawRecord): readonly string[] => {
  const data = isRecord(props['data'])
    ? props['data']
    : isRecord(props['fields'])
      ? props['fields']
      : {}
  return Object.keys(data)
}

/** The authorship field names of one table. */
const authorshipNamesOf = (
  app: AppForAuthorshipWriteValidation,
  tableName: string
): ReadonlySet<string> =>
  new Set([
    ...INTRINSIC_AUTHORSHIP_COLUMNS,
    ...(app.tables?.find((table) => table.name === tableName)?.fields ?? [])
      .filter((field) => AUTHORSHIP_FIELD_TYPES.has(field.type))
      .map((field) => field.name),
  ])

/** The warnings of one automation: one per record step that sets an authorship field. */
const automationWarnings = (
  app: AppForAuthorshipWriteValidation,
  automation: unknown
): readonly string[] => {
  if (!isRecord(automation) || typeof automation['name'] !== 'string') return []
  const automationName = automation['name']
  return stepsOf(automation['actions']).flatMap((step) => {
    if (step['type'] !== 'record') return []
    const props = isRecord(step['props']) ? step['props'] : {}
    const { table } = props
    if (typeof table !== 'string') return []
    const authorship = authorshipNamesOf(app, table)
    const named = writtenNamesOf(props).filter((name) => authorship.has(name))
    if (named.length === 0) return []
    const stepName = typeof step['name'] === 'string' ? ` step '${step['name']}'` : ''
    return [
      `Automation '${automationName}'${stepName} sets ${named.join(', ')} on table '${table}': ` +
        'Sovrium stamps who made, changed or deleted a record, and when, itself, ' +
        'so the value is not written',
    ]
  })
}

/** One warning per automation step that sets who made, changed or deleted a record, or when. */
export const authorshipWriteWarnings = (app: AppForAuthorshipWriteValidation): readonly string[] =>
  (app.automations ?? []).flatMap((automation) => automationWarnings(app, automation))
