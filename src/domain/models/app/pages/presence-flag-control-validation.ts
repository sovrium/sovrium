/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write-only presence flag (`_writeOnly.<field>`) named in a control the
 * server judges on the STORED record, refused when the app starts.
 *
 * The flag exists only beside a reader's projection of a record; the stored row
 * carries none. A button field's `visibleWhen` / `disabledWhen`, a table row
 * action's `visibleWhen` / `disabledWhen` and a page button's `disabledWhen`
 * are judged by the server on that stored row, so a condition on the flag could
 * never hold there: a "disable until the key is set" guard would be silently
 * open. `visibility.record` reads the reader's projection, so the flag stays
 * valid there and is not looked at here.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { PRESENCE_FLAG_PREFIX } from '@/domain/models/app/tables/condition-match-service'

type Node = Readonly<Record<string, unknown>>

/** The condition options of a control the server judges on the stored row. */
const CONTROL_OPTIONS = ['disabledWhen', 'visibleWhen'] as const
type ControlOption = (typeof CONTROL_OPTIONS)[number]

/** Every object under `value`, itself included, at any depth. */
const objectsUnder = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(objectsUnder)
  if (!isRecord(value)) return []
  return [value, ...Object.values(value).flatMap(objectsUnder)]
}

/** The first presence flag a condition names, at any depth, or `undefined`. */
const presenceFlagIn = (condition: unknown): string | undefined =>
  objectsUnder(condition)
    .map((node) => node['field'])
    .find(
      (field): field is string =>
        typeof field === 'string' && field.startsWith(PRESENCE_FLAG_PREFIX)
    )

/** A control naming a flag: the option it was written in and the flag. */
interface FlaggedOption {
  readonly option: ControlOption
  readonly flag: string
}

/** The first of `options` on `node` whose condition names a presence flag. */
const flaggedOptionOf = (
  node: Node,
  options: readonly ControlOption[]
): FlaggedOption | undefined =>
  options
    .map((option) => ({ option, flag: presenceFlagIn(node[option]) }))
    .find((entry): entry is FlaggedOption => entry.flag !== undefined)

/** The closing sentence every refusal shares. */
const REMEDY =
  "the server judges this condition on the stored record, which carries no reader's presence flag, so it would never hold. Draw what depends on presence with visibility.record, and guard the automation on its record step's _writeOnly flag"

/** The refusal of one page control naming a presence flag, or `undefined`. */
const pageControlRefusal = (node: Node): string | undefined => {
  if (node['type'] === 'button') {
    const flagged = flaggedOptionOf(node, ['disabledWhen'])
    if (flagged !== undefined) {
      return `a button declares ${flagged.option} on the presence flag '${flagged.flag}': ${REMEDY}`
    }
  }
  if (node['type'] !== 'table' || !Array.isArray(node['columns'])) return undefined
  const actions = node['columns'].flatMap((column: unknown) =>
    isRecord(column) && Array.isArray(column['actions']) ? column['actions'] : []
  )
  const flagged = actions
    .filter(isRecord)
    .map((action) => flaggedOptionOf(action, CONTROL_OPTIONS))
    .find((entry) => entry !== undefined)
  return flagged === undefined
    ? undefined
    : `a table row action declares ${flagged.option} on the presence flag '${flagged.flag}': ${REMEDY}`
}

/** The refusal of a button field naming a presence flag, or `undefined`. */
const buttonFieldRefusal = (field: unknown): string | undefined => {
  if (!isRecord(field) || field['type'] !== 'button') return undefined
  const flagged = flaggedOptionOf(field, CONTROL_OPTIONS)
  return flagged === undefined
    ? undefined
    : `button field '${String(field['name'])}' declares ${flagged.option} on the presence flag '${flagged.flag}': ${REMEDY}`
}

/** Minimal shape needed to validate presence-flag controls. */
interface AppForPresenceFlagControlValidation {
  readonly pages?: unknown
  readonly tables?: unknown
  readonly components?: unknown
}

/**
 * Refuse a presence flag in a server-judged control condition: a button
 * field's, a table row action's (in page components or layout), or a page
 * button's, `app.components` templates included.
 *
 * @returns `true` when no such control names a flag, or the first refusal.
 */
export const validatePresenceFlagControls = (
  app: AppForPresenceFlagControlValidation
): string | true => {
  const tables = Array.isArray(app.tables) ? app.tables : []
  const fieldError = tables
    .flatMap((table) => (isRecord(table) && Array.isArray(table['fields']) ? table['fields'] : []))
    .map(buttonFieldRefusal)
    .find((message) => message !== undefined)
  if (fieldError !== undefined) return fieldError
  const pages = Array.isArray(app.pages) ? app.pages : []
  const roots = [
    ...pages.flatMap((page) => (isRecord(page) ? [page['components'], page['layout']] : [])),
    app.components,
  ]
  return (
    objectsUnder(roots)
      .map(pageControlRefusal)
      .find((message) => message !== undefined) ?? true
  )
}
