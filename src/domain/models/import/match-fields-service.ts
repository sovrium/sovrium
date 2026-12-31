/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which field of the app each field of a source table fills, for a table whose
 * records go into one the app already has.
 *
 * One source field fills an app field with its whole column: the one having
 * the app's own name or label, else the first in the source's order by a
 * listed word. Every other one that could be it becomes a field of its own,
 * with all its values. A word naming several source fields (`first name + last
 * name`) puts them together when they are all there and no other field of the
 * source is that field. A field that could be two of the app's is added too.
 */

import { linkKey } from './link-pairing-service'
import { isComputedAppField, isStoredLink, type AppField, type AppTable } from './match-app-service'
import { isNamed, matchKeyOf } from './match-name-service'
import {
  isAttachmentField,
  isComputedSourceField,
  isLinkField,
  isUserField,
} from './match-source-service'
import type { CanonicalField, CanonicalTable } from './canonical-base'
import type { TableSourceTool } from './field-type-mappings'
import type { LastImport } from './last-import-service'
import type { LinkPlace } from './match-links-service'
import type { TablePlace } from './match-tables-service'

/** Where one source field goes. */
export type FieldPlace =
  /** Its values, converted, in the app's field; several fields with one target are put together. */
  | { readonly kind: 'field'; readonly source: CanonicalField; readonly target: AppField }
  /** Its links, in the app's link. */
  | { readonly kind: 'link'; readonly source: CanonicalField; readonly target: AppField }
  /** Its text names the records the app's link points to. */
  | { readonly kind: 'name'; readonly source: CanonicalField; readonly target: AppField }
  /** A field the app's table gains; `couldBe` names the app's fields it could have been. */
  | {
      readonly kind: 'added'
      readonly source: CanonicalField
      readonly couldBe: readonly AppField[]
    }
  /** Nothing to write: the app reads or computes it. */
  | {
      readonly kind: 'left'
      readonly source: CanonicalField
      /** The field of the app that held it, taken out since the last import. */
      readonly removed?: string
    }

/** The types a joined text can be written in. */
const TEXT_TYPES: ReadonlySet<string> = new Set(['single-line-text', 'long-text', 'rich-text'])

const isTextField = (field: AppField): boolean => TEXT_TYPES.has(field.type)

const holdsSeveral = (table: CanonicalTable, field: CanonicalField): boolean =>
  table.records.some((record) => {
    const value = record.values[field.sourceId]
    return Array.isArray(value) && value.length > 1
  })

/** What a source field put in an app field amounts to, by what the two are. */
const landing = (
  tool: TableSourceTool,
  table: CanonicalTable,
  { source, target }: { readonly source: CanonicalField; readonly target: AppField }
): FieldPlace => {
  const own: FieldPlace = { kind: 'added', source, couldBe: [] }
  if (isComputedAppField(target)) {
    return isComputedSourceField(tool, source) ? { kind: 'left', source } : own
  }
  if (isAttachmentField(tool, source)) {
    const fits =
      target.type === 'multiple-attachments' ||
      (target.type === 'single-attachment' && !holdsSeveral(table, source))
    return fits ? { kind: 'field', source, target } : own
  }
  if (isStoredLink(target)) {
    return isUserField(tool, source) ? own : { kind: 'name', source, target }
  }
  return { kind: 'field', source, target }
}

/** The app fields a source field could be: those of its own name, else those with its word. */
const candidatesOf = (
  target: AppTable,
  field: CanonicalField
): { readonly own: boolean; readonly fields: readonly AppField[] } => {
  const key = matchKeyOf(field.name)
  const own = target.fields.filter((one) => isNamed(one.own, field.name))
  return own.length > 0
    ? { own: true, fields: own }
    : { own: false, fields: target.fields.filter((one) => one.words.has(key)) }
}

/** {@link candidatesOf} each source field, read once: every rule below asks it of every field. */
type Candidates = (field: CanonicalField) => ReturnType<typeof candidatesOf>

const candidatesIn = (target: AppTable, fields: readonly CanonicalField[]): Candidates => {
  const read = new Map(fields.map((field) => [field, candidatesOf(target, field)] as const))
  return (field) => read.get(field) ?? candidatesOf(target, field)
}

/** A field of the app and the source fields that fill it, in the order they are read. */
interface Filling {
  readonly target: AppField
  readonly sources: readonly CanonicalField[]
}

/** The fillings an earlier import recorded, or a person wrote, that the app still has a field for. */
const recordedFillings = (
  table: TablePlace & { readonly target: AppTable },
  fields: readonly CanonicalField[]
): readonly Filling[] => {
  const entries = Object.entries(table.decision?.fields ?? {}).flatMap(([name, into]) => {
    const source = fields.find((field) => field.name === name)
    const target = table.target.fields.find((field) => field.name === into)
    return source === undefined || target === undefined ? [] : [{ source, target }]
  })
  return [...new Set(entries.map((entry) => entry.target))].map((target) => {
    const sources = entries.filter((entry) => entry.target === target).map((entry) => entry.source)
    return { target, sources: isTextField(target) ? sources : sources.slice(0, 1) }
  })
}

/** The fillings the words of an app field ask for, by putting several source fields together. */
const joinedFillings = (
  target: AppTable,
  fields: readonly CanonicalField[],
  candidates: Candidates,
  free: (field: AppField) => boolean
): readonly Filling[] =>
  target.fields
    .filter((field) => isTextField(field) && free(field))
    .flatMap((field) => {
      const sources = field.joins
        .map((parts) =>
          parts.flatMap((part) => fields.filter((one) => matchKeyOf(one.name) === part).slice(0, 1))
        )
        .find((found, index) => found.length === field.joins[index]?.length)
      if (sources === undefined) return []
      const whole = fields.some(
        (one) => !sources.includes(one) && candidates(one).fields.includes(field)
      )
      const elsewhere = sources.some((one) =>
        candidates(one).fields.some((other) => other !== field)
      )
      return whole || elsewhere ? [] : [{ target: field, sources }]
    })

/** The parts of a word whose whole is there: each is a field of its own, not the whole. */
const partsBeside = (
  target: AppTable,
  fields: readonly CanonicalField[],
  candidates: Candidates
): ReadonlySet<CanonicalField> =>
  new Set(
    target.fields.flatMap((field) =>
      field.joins.flatMap((parts) => {
        const sources = fields.filter((one) => parts.includes(matchKeyOf(one.name)))
        const whole = fields.some(
          (one) => !sources.includes(one) && candidates(one).fields.includes(field)
        )
        return whole && sources.length === parts.length ? sources : []
      })
    )
  )

/** The one source field that fills an app field nothing else fills: an own name first, then the first. */
const winnerFor = (
  fields: readonly CanonicalField[],
  field: AppField,
  candidates: Candidates
): CanonicalField | undefined => {
  const could = fields
    .map((source) => ({ source, ...candidates(source) }))
    .filter((one) => one.fields.length === 1 && one.fields[0] === field)
  return (could.find((one) => one.own) ?? could[0])?.source
}

/** The place of every field that is not a link, in the source's order. */
const placeValues = (
  tool: TableSourceTool,
  table: TablePlace & { readonly target: AppTable },
  fields: readonly CanonicalField[],
  linked: ReadonlySet<AppField>
): ReadonlyMap<CanonicalField, FieldPlace> => {
  const { target, source } = table
  const recorded = recordedFillings(table, fields).filter((one) => !linked.has(one.target))
  const placed = new Set(recorded.flatMap((one) => one.sources))
  const taken = new Set([...linked, ...recorded.map((one) => one.target)])
  const open = fields.filter((field) => !placed.has(field))
  const candidates = candidatesIn(target, fields)
  const joined = joinedFillings(target, open, candidates, (field) => !taken.has(field))
  const halves = partsBeside(target, open, candidates)
  const inJoin = new Set(joined.flatMap((one) => one.sources))
  const single = open.filter((field) => !inJoin.has(field) && !halves.has(field))
  const filled = new Set([...taken, ...joined.map((one) => one.target)])
  const winners = target.fields
    .filter((field) => !filled.has(field))
    .flatMap((field): readonly Filling[] => {
      const winner = winnerFor(single, field, candidates)
      return winner === undefined ? [] : [{ target: field, sources: [winner] }]
    })
  const fillings = [...recorded, ...joined, ...winners]
  return new Map(
    fields.map((field): readonly [CanonicalField, FieldPlace] => {
      const filling = fillings.find((one) => one.sources.includes(field))
      if (filling !== undefined) {
        return [field, landing(tool, source, { source: field, target: filling.target })]
      }
      const could = halves.has(field) ? [] : candidates(field).fields
      return [
        field,
        {
          kind: 'added',
          source: field,
          couldBe: could.filter((one) => !isComputedAppField(one)),
        },
      ]
    })
  )
}

/** A table whose fields have their place. */
export interface PlacedFields {
  readonly place: TablePlace & { readonly target: AppTable }
  readonly fields: readonly FieldPlace[]
}

const linkPlaceOf = (source: CanonicalField, link: LinkPlace): FieldPlace => {
  if (link.kind === 'link') return { kind: 'link', source, target: link.target }
  if (link.kind === 'far-side') return { kind: 'left', source }
  return { kind: 'added', source, couldBe: link.couldBe }
}

/** The field of the app a decision names that the last import knew there, and that is there no more. */
const removedField = (
  { name, target, decision }: TablePlace & { readonly target: AppTable },
  field: CanonicalField,
  last: LastImport | undefined
): string | undefined => {
  const into = decision?.fields[field.name]
  if (into === undefined || target.fields.some((one) => one.name === into)) return undefined
  return last?.fields[name]?.includes(into) === true ? into : undefined
}

/** Place every field of a table that receives records, in the source's order. */
export const placeFields = (
  tool: TableSourceTool,
  place: TablePlace & { readonly target: AppTable },
  links: ReadonlyMap<string, LinkPlace>,
  last?: LastImport
): PlacedFields => {
  const removed = new Map(
    place.source.fields.flatMap((field) => {
      const into = removedField(place, field, last)
      return into === undefined ? [] : [[field, into] as const]
    })
  )
  const linkOf = (field: CanonicalField) =>
    removed.has(field) ? undefined : links.get(linkKey(place.source.sourceId, field.sourceId))
  const linked = new Set(
    place.source.fields.flatMap((field) => {
      const link = linkOf(field)
      return link?.kind === 'link' ? [link.target] : []
    })
  )
  // A link to a table that is not imported has nothing to be tied to: its field is added.
  const plain = place.source.fields.filter(
    (field) => !isLinkField(tool, field) && !removed.has(field)
  )
  const values = placeValues(tool, place, plain, linked)
  const named = new Set(
    [...values.values()].flatMap((one) => (one.kind === 'name' ? [one.target] : []))
  )
  const fields = place.source.fields.map((source): FieldPlace => {
    const taken = removed.get(source)
    if (taken !== undefined) return { kind: 'left', source, removed: taken }
    const link = linkOf(source)
    const found = link === undefined ? values.get(source) : linkPlaceOf(source, link)
    if (found === undefined) return { kind: 'added', source, couldBe: [] }
    // A link the names filled is no longer one another link could have been.
    return found.kind === 'added' && link !== undefined
      ? { ...found, couldBe: found.couldBe.filter((field) => !named.has(field)) }
      : found
  })
  return { place, fields }
}
