/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records of a source table as the app's own table takes them: each value
 * converted for the field that holds it, the values it could not take kept as
 * written, and those of the fields the table gains left as the source had them.
 *
 * Text naming the records of another table is only collected here: finding the
 * records it names needs every table first (`match-linked-names-service`).
 */

import { isStoredLink, linksToSeveral } from './match-app-service'
import { isChoiceField, planChoices, type ChoicePlan } from './match-choices-service'
import { fitValue, writtenText, type Fitted, type FittingContext } from './match-values-service'
import type {
  CanonicalBase,
  CanonicalField,
  CanonicalRecord,
  CanonicalTable,
  CanonicalValue,
} from './canonical-base'
import type { TableSourceTool } from './field-type-mappings'
import type { AppField } from './match-app-service'
import type { FieldPlace, PlacedFields } from './match-fields-service'
import type { RecordIdOf } from './match-lists-service'

/** One record as the app's table takes it. */
export interface FittedRecord {
  readonly id: string
  readonly createdAt?: string
  /** The values of the app's own fields, by field name. */
  readonly values: Readonly<Record<string, CanonicalValue>>
  /** What an app's field could not take, as written, by that field's name. */
  readonly kept: Readonly<Record<string, string>>
  /** The values of the fields the table gains, by source field id. */
  readonly gained: Readonly<Record<string, CanonicalValue>>
  /** The names standing where the app has a link, by source field id. */
  readonly names: Readonly<Record<string, readonly string[]>>
}

/** A table's records, fitted. */
export interface FittedTable {
  readonly placed: PlacedFields
  readonly records: readonly FittedRecord[]
  /** Where the choices of each source field go, by source field id. */
  readonly choices: ReadonlyMap<string, ChoicePlan>
}

/** What the fitting reads besides the table. */
export interface RecordFitting {
  readonly tool: TableSourceTool
  readonly base: CanonicalBase
  readonly idOf: RecordIdOf
  readonly values: Pick<FittingContext, 'zone' | 'maxLineLength'>
}

/** One field of the app, and the source fields that fill it. */
export interface TargetFilling {
  readonly kind: 'field' | 'link' | 'name'
  readonly target: AppField
  readonly sources: readonly CanonicalField[]
}

const orderOf = (names: Readonly<Record<string, string>> | undefined, field: CanonicalField) =>
  Object.keys(names ?? {}).indexOf(field.name)

/** The order the parts of one field are read in: the decision's, else the word's. */
const inReadingOrder = (
  { place }: PlacedFields,
  target: AppField,
  sources: readonly CanonicalField[],
  keyOf: (field: CanonicalField) => string
): readonly CanonicalField[] => {
  if (sources.length < 2) return sources
  const recorded = place.decision?.fields
  if (sources.every((source) => orderOf(recorded, source) !== -1)) {
    return sources.toSorted((a, b) => orderOf(recorded, a) - orderOf(recorded, b))
  }
  const keys = sources.map(keyOf)
  const join = target.joins.find(
    (parts) => parts.length === keys.length && keys.every((key) => parts.includes(key))
  )
  return join === undefined
    ? sources
    : sources.toSorted((a, b) => join.indexOf(keyOf(a)) - join.indexOf(keyOf(b)))
}

/** Every field of the app a table's fields fill, each once, with its sources in reading order. */
export const fillingsOf = (
  placed: PlacedFields,
  keyOf: (field: CanonicalField) => string
): readonly TargetFilling[] => {
  const filling = placed.fields.filter(
    (one): one is Extract<FieldPlace, { readonly kind: 'field' | 'link' | 'name' }> =>
      one.kind === 'field' || one.kind === 'link' || one.kind === 'name'
  )
  return [...new Set(filling.map((one) => one.target))].map((target) => {
    const mine = filling.filter((one) => one.target === target)
    return {
      kind: mine[0]?.kind ?? 'field',
      target,
      sources: inReadingOrder(
        placed,
        target,
        mine.map((one) => one.source),
        keyOf
      ),
    }
  })
}

const listed = (value: CanonicalValue | undefined): readonly unknown[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]

interface Link {
  readonly kind: 'link'
  readonly table: string
  readonly record: string
}

const linksIn = (value: CanonicalValue | undefined): readonly Link[] =>
  listed(value).filter(
    (item): item is Link =>
      typeof item === 'object' && item !== null && (item as Partial<Link>).kind === 'link'
  )

/** What the source shows for one of its records: its main field, else its id. */
const shownName = (table: CanonicalTable | undefined, record: string): string => {
  const main = table?.fields.find((field) => field.primary === true) ?? table?.fields[0]
  const value = table?.records.find((one) => one.sourceId === record)?.values[main?.sourceId ?? '']
  return value === undefined || value === null ? record : writtenText(value)
}

/** A value with every link in it naming the id its record is kept under. */
export const relinked = (value: CanonicalValue, idOf: RecordIdOf): CanonicalValue => {
  const one = (item: unknown): unknown =>
    linksIn(item as CanonicalValue).length === 0
      ? item
      : { ...(item as Link), record: idOf((item as Link).table, (item as Link).record) }
  return (Array.isArray(value) ? value.map(one) : one(value)) as CanonicalValue
}

/** The links a record holds, in the app's link: several only where the app's takes several. */
const fitLink = (
  target: AppField,
  value: CanonicalValue | undefined,
  known: (link: Link) => boolean
): Fitted => {
  const links = linksIn(value).filter(known)
  if (links.length === 0) return { kind: 'empty' }
  return links.length === 1 || linksToSeveral(target)
    ? { kind: 'fits', value: links }
    : { kind: 'unfit' }
}

/** The one value several source fields make: the parts that hold something, one space between. */
const joinedValue = (
  record: CanonicalRecord,
  sources: readonly CanonicalField[]
): CanonicalValue | undefined => {
  const [only, ...more] = sources
  if (more.length === 0) return only === undefined ? undefined : record.values[only.sourceId]
  return sources
    .flatMap((source) => {
      const value = record.values[source.sourceId]
      const text = value === undefined || value === null ? '' : writtenText(value).trim()
      return text === '' ? [] : [text]
    })
    .join(' ')
}

/** The names a cell gives a link: one per cell, or one per item of a list the source holds. */
const namesIn = (value: CanonicalValue | undefined): readonly string[] =>
  listed(value).flatMap((item) => {
    const text = item === null ? '' : writtenText(item as CanonicalValue).trim()
    return text === '' ? [] : [text]
  })

/** The records of one table, fitted to the app's. */
export const fitRecords = (
  placed: PlacedFields,
  fillings: readonly TargetFilling[],
  { tool, base, idOf, values }: RecordFitting
): FittedTable => {
  const { source: table, decision } = placed.place
  const choices = new Map(
    fillings
      .filter((one) => one.kind === 'field' && isChoiceField(one.target))
      .flatMap(({ target, sources }) =>
        sources.map((source) => {
          const decided = decision?.choices?.[source.name]
          const column = table.records.map((record) => record.values[source.sourceId])
          return [
            source.sourceId,
            planChoices({
              tool,
              source,
              target,
              values: column,
              ...(decided === undefined ? {} : { decided }),
            }),
          ] as const
        })
      )
  )
  const ids = new Map(
    base.tables.map((one) => [one.sourceId, new Set(one.records.map((r) => r.sourceId))] as const)
  )
  const known = (link: Link): boolean => ids.get(link.table)?.has(link.record) === true
  const gained = placed.fields.filter((one) => one.kind === 'added').map((one) => one.source)
  const contexts = new Map(
    fillings.map(({ target, sources }) => {
      const plan = choices.get(sources[0]?.sourceId ?? '')
      return [target, plan === undefined ? values : { ...values, choices: plan }] as const
    })
  )
  const fitOne = (record: CanonicalRecord, { kind, target, sources }: TargetFilling): Fitted => {
    const value = joinedValue(record, sources)
    return kind === 'link'
      ? fitLink(target, value, known)
      : fitValue(target, value, contexts.get(target) ?? values)
  }
  const keptText = (record: CanonicalRecord, { sources, target }: TargetFilling): string => {
    const value = joinedValue(record, sources) ?? ''
    return isStoredLink(target)
      ? linksIn(value)
          .map((link) =>
            shownName(
              base.tables.find((one) => one.sourceId === link.table),
              link.record
            )
          )
          .join(', ')
      : writtenText(value)
  }
  const written = fillings.filter((one) => one.kind !== 'name')
  const named = fillings.filter((one) => one.kind === 'name').flatMap((one) => one.sources)
  return {
    placed,
    choices,
    records: table.records.map((record): FittedRecord => {
      const fitted = written.map((one) => [one, fitOne(record, one)] as const)
      return {
        id: idOf(table.sourceId, record.sourceId),
        ...(record.createdAt === undefined ? {} : { createdAt: record.createdAt }),
        values: Object.fromEntries(
          fitted.flatMap(([{ target }, one]) =>
            one.kind === 'fits' ? [[target.name, relinked(one.value, idOf)] as const] : []
          )
        ),
        kept: Object.fromEntries(
          fitted.flatMap(([filling, one]) =>
            one.kind === 'unfit' ? [[filling.target.name, keptText(record, filling)] as const] : []
          )
        ),
        gained: Object.fromEntries(
          gained.flatMap((field) => {
            const value = record.values[field.sourceId]
            return value === undefined ? [] : [[field.sourceId, relinked(value, idOf)] as const]
          })
        ),
        names: Object.fromEntries(
          named.map((field) => [field.sourceId, namesIn(record.values[field.sourceId])] as const)
        ),
      }
    }),
  }
}
