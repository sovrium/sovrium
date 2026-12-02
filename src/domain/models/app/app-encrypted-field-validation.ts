/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules of `encrypted` on a write-only `long-text` field ([internal ref] D1) that
 * need the whole app, or the config as its author wrote it.
 *
 * An encrypted value is stored as an envelope that is random per write, so
 * anything that compares, orders or indexes the stored value would compare
 * ciphertext: a record step filtering, sorting or aggregating on it, a
 * `batchUpsert` matching on it, a record trigger watching it or testing it in a
 * condition. The envelope is bound to the table id and the field id, so both
 * must be written by the author: an id the decoder assigns by position moves
 * the day a table or a field is inserted above it, and every value written
 * under the old one stops reading.
 *
 * Each message names the table, the field and `encrypted`. The rules a table
 * judges on its own live beside the other write-only rules
 * (`encryptedFieldTableRefusals`).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { flattenActions } from './automations/step-read-service'
import { entriesOfType } from './automations/trigger-entries-service'
import { declaredEncryption } from './tables/write-only-field-service'
import {
  encryptedFieldTableRefusals,
  encryptedRefusal,
  fieldsNamedIn,
} from './tables/write-only-validation'
import type { App } from './app'

/** The encrypted fields of each table, by table name. */
const encryptedFieldsByTable = (app: App): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    (app.tables ?? []).flatMap((table) => {
      const names = table.fields
        .filter((field) => declaredEncryption(field) !== undefined)
        .map((field) => field.name)
      return names.length === 0 ? [] : [[table.name, new Set(names)] as const]
    })
  )

/** The table `name` as the author wrote it, when the raw config has one. */
const rawTableNamed = (
  raw: unknown,
  name: string
): Readonly<Record<string, unknown>> | undefined => {
  const tables = isRecord(raw) && Array.isArray(raw['tables']) ? raw['tables'] : []
  return tables.filter(isRecord).find((table) => table['name'] === name)
}

/** An encrypted field whose table or own `id` the author did not write. */
const missingIdRefusals = (
  raw: unknown,
  encrypted: ReadonlyMap<string, ReadonlySet<string>>
): readonly string[] =>
  [...encrypted].flatMap(([tableName, names]) => {
    const table = rawTableNamed(raw, tableName)
    if (table === undefined) return []
    const fields = Array.isArray(table['fields']) ? table['fields'].filter(isRecord) : []
    return [...names].flatMap((name) => {
      if (table['id'] === undefined) {
        return [
          encryptedRefusal(
            tableName,
            name,
            'requires an explicit id on its table: the envelope is bound to it'
          ),
        ]
      }
      const field = fields.find((candidate) => candidate['name'] === name)
      return field !== undefined && field['id'] === undefined
        ? [
            encryptedRefusal(
              tableName,
              name,
              'requires an explicit id on the field: the envelope is bound to it'
            ),
          ]
        : []
    })
  })

/** The fields one record step's props compare or order on, each with how. */
const comparedByStep = (
  props: Readonly<Record<string, unknown>>
): ReadonlyArray<{ readonly field: string; readonly how: string }> => {
  const { groupBy, matchField } = props
  const grouped = (Array.isArray(groupBy) ? groupBy : [groupBy]).filter(
    (name): name is string => typeof name === 'string'
  )
  return [
    ...fieldsNamedIn(props['filter']).map((field) => ({ field, how: 'filtered on' })),
    ...fieldsNamedIn(props['sort']).map((field) => ({ field, how: 'sorted on' })),
    ...(typeof matchField === 'string'
      ? [{ field: matchField, how: 'matched on by a batchUpsert matchField' }]
      : []),
    ...[...fieldsNamedIn(props['aggregations']), ...grouped].map((field) => ({
      field,
      how: 'aggregated or grouped on',
    })),
  ]
}

/** A record step comparing, ordering or aggregating on an encrypted field. */
const stepRefusals = (
  app: App,
  encrypted: ReadonlyMap<string, ReadonlySet<string>>
): readonly string[] =>
  (app.automations ?? []).flatMap((automation) =>
    flattenActions(automation.actions as ReadonlyArray<object>).flatMap((action) => {
      const step = action as {
        readonly type?: unknown
        readonly name?: unknown
        readonly props?: unknown
      }
      const props = isRecord(step.props) ? step.props : {}
      const { table } = props
      const names = typeof table === 'string' ? encrypted.get(table) : undefined
      if (step.type !== 'record' || names === undefined) return []
      return comparedByStep(props)
        .filter(({ field }) => names.has(field))
        .map(({ field, how }) =>
          encryptedRefusal(
            String(table),
            field,
            `cannot be ${how} by step "${String(step.name)}" of automation "${automation.name}": it would compare ciphertext`
          )
        )
    })
  )

/** A record trigger watching an encrypted field, or testing it in a condition. */
const triggerRefusals = (
  app: App,
  encrypted: ReadonlyMap<string, ReadonlySet<string>>
): readonly string[] =>
  entriesOfType(app.automations ?? [], 'record').flatMap(({ automation, trigger }) => {
    const names = encrypted.get(trigger.table)
    if (names === undefined) return []
    const watched = (trigger.watchFields ?? []).filter((name) => names.has(name))
    const tested = fieldsNamedIn((trigger as { readonly condition?: unknown }).condition).filter(
      (name) => names.has(name)
    )
    return [
      ...watched.map((field) =>
        encryptedRefusal(
          trigger.table,
          field,
          `cannot be in the watchFields of automation "${automation}": a rewrite always changes the envelope`
        )
      ),
      ...tested.map((field) =>
        encryptedRefusal(
          trigger.table,
          field,
          `cannot be tested by a trigger condition of automation "${automation}": it would compare ciphertext`
        )
      ),
    ]
  })

/**
 * Every refusal of `encrypted` across the app, in order: the table's own
 * rules, the ids the author must write, the record steps, the record triggers.
 * `raw` is the config as written, read for the ids alone. Pure.
 */
export const validateEncryptedFields = (app: App, raw: unknown): readonly string[] => {
  const encrypted = encryptedFieldsByTable(app)
  if (encrypted.size === 0) return []
  return [
    ...(app.tables ?? []).flatMap((table) => encryptedFieldTableRefusals(table)),
    ...missingIdRefusals(raw, encrypted),
    ...stepRefusals(app, encrypted),
    ...triggerRefusals(app, encrypted),
  ]
}
