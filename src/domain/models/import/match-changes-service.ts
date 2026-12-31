/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What each table of the app gains from an import: the fields the source had
 * and it lacked, the extra ones that keep a value as written, the field its
 * source ids are kept in, the choices added to its own, and the rules taken
 * off. The writer applies the same list to the files, an edit at a time.
 */

import {
  namesOfAddedFields,
  numbersOfAddedFields,
  type AddedInto,
} from '@/domain/models/app/tables/added-identity-service'
import { SOURCE_ID_FIELD } from './field-type-mappings'
import { keepingName } from './match-name-service'
import { SOURCE_ID_ENTRY } from './table-mapper-service'
import type { ConfigEntry } from './field-settings-service'
import type { AppField, AppTable } from './match-app-service'
import type { PlacedTable } from './match-draft-service'
import type { FilledTable, NamedRecords } from './match-linked-names-service'
import type { LiftedRule } from './match-rules-service'
import type { TablePlan } from './table-mapper-service'

/** The edits to one table of the app. */
export interface TableChange {
  readonly table: string
  /** Its place in the config's `tables`. */
  readonly position: number
  readonly fields: readonly ConfigEntry[]
  readonly options: readonly { readonly field: string; readonly options: readonly unknown[] }[]
  readonly lifted: readonly { readonly field: string; readonly rule: LiftedRule['rule'] }[]
}

/** The extra field that keeps what an app's field could not take. */
export interface KeepingField {
  readonly table: AppTable
  readonly field: AppField
  readonly name: string
  readonly label: string
  /** Whether the app has it already, from an earlier import. */
  readonly held: boolean
}

/** The fields that keep values as written, one per field of the app that could not take one. */
export const keepingFieldsOf = (
  tables: readonly FilledTable[],
  placed: readonly PlacedTable[],
  into: AddedInto
): readonly KeepingField[] => {
  const targets = [
    ...new Set(
      tables.flatMap(({ fitted }) => {
        const { target } = fitted.placed.place
        return target.fields
          .filter((field) => fitted.records.some((record) => record.kept[field.name] !== undefined))
          .map((field) => ({ table: target, field }))
      })
    ),
  ]
  const once = targets.filter(
    (one, index) => targets.findIndex((other) => other.field === one.field) === index
  )
  return once.map(({ table, field }): KeepingField => {
    const wanted = keepingName(field)
    const label = `${field.label} (original)`
    // Left by an earlier import, under another name when its own was taken: the values go on
    // where the others are.
    const held = table.fields.find(
      (one) =>
        one.type === 'long-text' &&
        (one.name === wanted || (one.label === label && one.name.startsWith(`${wanted}_`)))
    )
    if (held !== undefined) return { table, field, name: held.name, label: held.label, held: true }
    const gained = placed
      .filter((one) => one.place.target === table)
      .flatMap((one) => [...one.gained.values()])
    const [name = wanted] = namesOfAddedFields(into, table.name, [wanted], new Set(gained))
    return { table, field, name, label, held: false }
  })
}

const withoutId = ({ id: _id, ...rest }: ConfigEntry): ConfigEntry => rest

/** The entries of the fields the source brings to one table, as the mapper typed them. */
const gainedEntries = (
  table: AppTable,
  placed: readonly PlacedTable[],
  plan: TablePlan
): readonly ConfigEntry[] =>
  placed
    .filter((one) => one.place.target === table)
    .flatMap((one) => {
      const names = new Set(one.gained.values())
      const entry = plan.tables.find(
        (mapped) => mapped.source.sourceId === one.place.source.sourceId
      )
      const fields = (entry?.entry['fields'] ?? []) as readonly ConfigEntry[]
      return fields.filter((field) => names.has(String(field['name']))).map(withoutId)
    })

/** New fields, each with a number no field of the table ever had. */
const numbered = (
  into: AddedInto,
  table: AppTable,
  fields: readonly ConfigEntry[]
): readonly ConfigEntry[] => {
  const names = fields.map((field) => String(field['name']))
  const numbers = numbersOfAddedFields(into, table.name, names)
  return fields.map((field, index) => ({ id: numbers[index], ...field }))
}

/** Whether a record this import writes has a choice: one a person took out returns for no other. */
export type NeedsChoice = (table: string, field: string, choice: string) => boolean

/** The value of a choice, however its field writes its options. */
export const choiceValueOf = (option: unknown): string =>
  typeof option === 'object' && option !== null
    ? String((option as Readonly<Record<string, unknown>>)['value'])
    : String(option)

/** The choices the lists of one table add to its fields, a choice two lists bring once. */
const addedOptions = (
  table: AppTable,
  tables: readonly FilledTable[],
  needs: NeedsChoice
): TableChange['options'] => {
  const added = tables
    .filter(({ fitted }) => fitted.placed.place.target === table)
    .flatMap(({ fitted, fillings }) =>
      fillings.flatMap(({ target, sources }) =>
        sources.flatMap((source) =>
          (fitted.choices.get(source.sourceId)?.added ?? [])
            .filter((option) => needs(table.name, target.name, choiceValueOf(option)))
            .map((option) => ({ target, option }))
        )
      )
    )
  return [...Map.groupBy(added, (one) => one.target.name)].map(([field, options]) => ({
    field,
    options: [
      ...new Map(options.map(({ option }) => [JSON.stringify(option), option] as const)).values(),
    ],
  }))
}

/** The edits to every table of the app that receives records, in the app's order. */
export const tableChangesOf = (input: {
  readonly tables: readonly FilledTable[]
  readonly placed: readonly PlacedTable[]
  readonly plan: TablePlan
  readonly named: readonly NamedRecords[]
  readonly keeping: readonly KeepingField[]
  readonly lifted: readonly LiftedRule[]
  readonly needs: NeedsChoice
  /** The app the fields go in: each gets a number nothing there had. */
  readonly into: AddedInto
}): readonly TableChange[] => {
  const { tables, placed, plan, named, keeping, lifted, needs, into } = input
  const receiving = [
    ...new Set([
      ...tables.map(({ fitted }) => fitted.placed.place.target),
      ...named.map((one) => one.table),
    ]),
  ].toSorted((a, b) => a.position - b.position)
  return receiving
    .map((table): TableChange => {
      const kept = keeping
        .filter((one) => one.table === table && !one.held)
        .map(({ name, label }) => ({ name, label, type: 'long-text' }))
      const keyed = table.fields.some((field) => field.name === SOURCE_ID_FIELD)
      return {
        table: table.name,
        position: table.position,
        fields: numbered(into, table, [
          ...gainedEntries(table, placed, plan),
          ...kept,
          ...(keyed ? [] : [SOURCE_ID_ENTRY]),
        ]),
        options: addedOptions(table, tables, needs),
        lifted: lifted
          .filter((one) => one.table === table.name)
          .map(({ field, rule }) => ({ field, rule })),
      }
    })
    .filter((one) => one.fields.length + one.options.length + one.lifted.length > 0)
}

type Json = Readonly<Record<string, unknown>>

const changedField = (field: Json, change: TableChange): Json => {
  const added = change.options.find((one) => one.field === field['name'])
  const lifted = change.lifted.filter((one) => one.field === field['name'])
  return {
    ...field,
    ...(added === undefined || !Array.isArray(field['options'])
      ? {}
      : { options: [...(field['options'] as readonly unknown[]), ...added.options] }),
    ...Object.fromEntries(lifted.map(({ rule }) => [rule, false] as const)),
  }
}

/** The config with the changes in place, as the app would read it once the files are written. */
export const withTableChanges = (parsed: unknown, changes: readonly TableChange[]): unknown => {
  if (changes.length === 0) return parsed
  const root = parsed as Json
  const tables = (Array.isArray(root['tables']) ? root['tables'] : []) as readonly Json[]
  return {
    ...root,
    tables: tables.map((table, position) => {
      const change = changes.find((one) => one.position === position)
      if (change === undefined) return table
      const fields = (Array.isArray(table['fields']) ? table['fields'] : []) as readonly Json[]
      return {
        ...table,
        fields: [...fields.map((field) => changedField(field, change)), ...change.fields],
      }
    }),
  }
}
