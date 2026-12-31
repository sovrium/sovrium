/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The details whose values a change of the app takes from its records: those it
 * no longer has, and those whose new choices or kind cannot hold every value.
 * Read on the two versions of the app, and on what its database last took when
 * the values themselves are looked for: how many go is for the caller to count.
 */

import { isSameBusinessName } from '@/domain/kernel/matching/business-name-match'
import { readAppParts, type EntityPart, type FieldPart } from './edit-operation-app-parts-service'
import { findDetailsLetGo, type DetailLetGo } from './tables/destructive-change-validation'
import {
  entryNumbers,
  holdsValues as holdsItsValues,
  pairDetails,
  pairKinds,
} from './tables/identity-pairing-service'
import { tablesOfConfig, type LastTakenTables } from './tables/last-taken-service'
import { valueChangeOf, type FieldShape } from './tables/value-change-service'

/** A kind of thing or a detail, as one version of the app identifies it. */
export interface NamedPart {
  readonly id?: number | undefined
  readonly name: string
}

/**
 * The one of `parts`, a version of the app, that `named` is there: by its name,
 * else by its number (`identity-pairing-service.ts` pairs whole versions).
 */
export const partNamed = <Part extends NamedPart>(
  parts: readonly Part[],
  { id, name }: NamedPart
): Part | undefined => {
  const byName = parts.find((part) => part.name === name)
  return byName ?? (id === undefined ? undefined : parts[entryNumbers(parts).indexOf(id)])
}

/**
 * The values of a detail as a card names them: "phone of clients", or "Phone
 * (Clients)" when another kind of thing among `entities` has a detail of the
 * same name, a linked one first, so nobody reads one for the other.
 */
export const valuesWords = (
  entity: EntityPart,
  field: FieldPart,
  entities: readonly EntityPart[]
): string =>
  entities.some(
    (other) =>
      other.name !== entity.name &&
      other.fields.some(({ display }) => isSameBusinessName(display, field.display))
  )
    ? `${field.display} (${entity.display})`
    : `${field.display.toLowerCase()} of ${entity.display.toLowerCase()}`

/**
 * Whether the records themselves hold what `field` shows: not a detail the app
 * works out, which comes back by itself. A number the app gives is held: given
 * again, it may be another one.
 */
export const holdsValues = ({ type, raw }: FieldPart): boolean =>
  holdsItsValues({ type, relationType: raw['relationType'] })

/** Each detail of the kind of thing `before` that `after` keeps, with the detail it is there. */
export const sameDetails = (
  before: EntityPart,
  after: EntityPart
): ReadonlyMap<FieldPart, FieldPart> => {
  const pairs = pairDetails(
    before.fields.map(({ raw }) => raw),
    after.fields.map(({ raw }) => raw)
  )
  return new Map(
    before.fields.flatMap((field) => {
      const now = after.fields.find(({ raw }) => raw === pairs.get(field.raw))
      return now === undefined ? [] : [[field, now] as const]
    })
  )
}

/** A detail whose values a change takes, some or all. */
export interface LeavingValues {
  readonly entity: EntityPart
  readonly field: FieldPart
  /** The detail as the change writes it; absent when it goes whole. */
  readonly after: FieldShape | undefined
}

/**
 * The details of the kinds of thing both versions have whose values the change
 * from `before` to `after` takes.
 */
export const leavingValuesOf = (
  before: readonly EntityPart[],
  after: readonly EntityPart[]
): readonly LeavingValues[] =>
  [...pairKinds(before, after)].flatMap(([entity, kept]) => {
    const details = sameDetails(entity, kept)
    return entity.fields.filter(holdsValues).flatMap((field): readonly LeavingValues[] => {
      const now = details.get(field)
      if (now === undefined) return [{ entity, field, after: undefined }]
      return valueChangeOf(field.raw, now.raw) === undefined
        ? []
        : [{ entity, field, after: now.raw }]
    })
  })

/** A detail as the app's database holds it: the names its values are under, and its shape there. */
export interface HeldDetail {
  readonly table: string
  readonly column: string
  readonly shape: FieldShape
}

/** What a change takes from one detail, with where its values are read. */
export interface TakenValuesOfDetail extends LeavingValues {
  /** Absent when the database never took the detail: it holds none of its values. */
  readonly held: HeldDetail | undefined
  /** An earlier change took it out, was allowed to, and the database has not taken that change. */
  readonly settled: boolean
}

type Entry = Readonly<Record<string, unknown>>

const detailsOf = (table: Entry): readonly Entry[] =>
  Array.isArray(table['fields']) ? (table['fields'] as readonly Entry[]) : []

const nameOf = (entry: Entry): string => String(entry['name'])

/**
 * How the app's database holds a detail of `entities`, the app as it is now:
 * nothing for one it never took; the names of the app where it cannot say.
 */
export const heldIn = (
  lastTaken: LastTakenTables,
  entities: readonly EntityPart[]
): ((entity: EntityPart, field: FieldPart) => HeldDetail | undefined) => {
  if (lastTaken.kind !== 'read')
    return (entity, field) => ({ table: entity.name, column: field.name, shape: field.raw })
  const took = tablesOfConfig(lastTaken)
  return (entity, field) => {
    const kinds = pairKinds(
      took,
      entities.map(({ raw }) => raw)
    )
    const table = took.find((one) => kinds.get(one) === entity.raw)
    if (table === undefined) return undefined
    const details = pairDetails(
      detailsOf(table),
      entity.fields.map(({ raw }) => raw)
    )
    const detail = detailsOf(table).find((one) => details.get(one) === field.raw)
    return detail === undefined
      ? undefined
      : { table: nameOf(table), column: nameOf(detail), shape: detail }
  }
}

/** A detail an earlier change took values of, as the parts of the app name it. */
export const partsLetGo = (
  { from, was, detail, current }: DetailLetGo,
  before: readonly EntityPart[],
  after: readonly EntityPart[]
): Pick<LeavingValues, 'entity' | 'field'> | undefined => {
  const kinds = pairKinds(before, after)
  const isFrom = (entity: EntityPart): boolean => kinds.get(entity)?.name === from['name']
  const [held] = readAppParts({ tables: [{ ...was, fields: [detail] }] }).entities
  const entity = before.find(isFrom) ?? held
  const field = entity?.fields.find(({ raw }) => raw === current) ?? held?.fields[0]
  return entity === undefined || field === undefined ? undefined : { entity, field }
}

/**
 * Every detail whose values go once the app takes `candidateParsed`: those this
 * change takes ({@link leavingValuesOf}), then those an earlier one did and the
 * database still holds. Both configs are the `$ref`-resolved ones, as parsed.
 */
export const takenValuesOf = (
  currentParsed: unknown,
  candidateParsed: unknown,
  lastTaken: LastTakenTables
): readonly TakenValuesOfDetail[] => {
  const before = readAppParts(currentParsed).entities
  const after = readAppParts(candidateParsed).entities
  const holderOf = heldIn(lastTaken, before)
  return [
    ...leavingValuesOf(before, after).map((leaving) => ({
      ...leaving,
      held: holderOf(leaving.entity, leaving.field),
      settled: false,
    })),
    ...findDetailsLetGo(currentParsed, candidateParsed, lastTaken)
      .filter(({ earlier, detail }) => earlier && holdsItsValues(detail))
      .flatMap((one) => {
        const parts = partsLetGo(one, before, after)
        const held = { ...one.kept, shape: one.detail }
        return parts === undefined
          ? []
          : [{ ...parts, after: one.after, held, settled: one.allowed }]
      }),
  ]
}
