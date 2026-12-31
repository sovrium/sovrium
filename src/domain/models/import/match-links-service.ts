/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which link of the app a source link fills, when its records go into the
 * app's own tables.
 *
 * A link follows the table it points to: whatever it is called, it fills the
 * app's link between the two tables when it is the only one on each side. A
 * link from a table to itself, and one of several between the same two tables,
 * says nothing by its target: only its name decides, or nothing does.
 *
 * A two-way source link is two fields listing the same pairs. The app stores
 * the pair on one of its two tables, which need not be the side the source
 * would store it on, so the end standing on the app's storing table is the one
 * that fills the link, and the other end is left out: the app reads it back.
 */

import { linkKey, linkTargetOf, type LinkShape } from './link-pairing-service'
import { isStoredLink, linkedTableOf, type AppField } from './match-app-service'
import { isNamed, matchKeyOf } from './match-name-service'
import type { CanonicalField } from './canonical-base'
import type { TablePlace } from './match-tables-service'

/** Where one end of a source link goes. */
export type LinkPlace =
  | { readonly kind: 'link'; readonly target: AppField }
  /** The far end of a link that found its place: the app reads it back. */
  | { readonly kind: 'far-side' }
  /** A link of its own; `couldBe` names the app's links between the same tables. */
  | { readonly kind: 'own'; readonly couldBe: readonly AppField[] }

/** One end of a source link: the field, on its placed table, and the table it points to. */
interface End {
  readonly key: string
  readonly place: TablePlace
  readonly field: CanonicalField
  /** The name of the table it points to, in the app. */
  readonly to: string
}

/** One source link, by its one or two ends. */
type Relation = readonly [End, ...End[]]

const relationsOf = (
  places: readonly TablePlace[],
  links: ReadonlyMap<string, LinkShape>
): readonly Relation[] => {
  const nameOf = new Map(places.map((place) => [place.source.sourceId, place.name] as const))
  const ends = new Map(
    places.flatMap((place) =>
      place.source.fields.flatMap((field): readonly (readonly [string, End])[] => {
        const key = linkKey(place.source.sourceId, field.sourceId)
        const to = nameOf.get(linkTargetOf(field) ?? '')
        return links.has(key) && to !== undefined ? [[key, { key, place, field, to }]] : []
      })
    )
  )
  const order = [...ends.keys()]
  return [...ends.values()].flatMap((end): readonly Relation[] => {
    const partner = ends.get(links.get(end.key)?.reciprocal ?? '')
    if (partner === undefined) return [[end]]
    return order.indexOf(end.key) < order.indexOf(partner.key) ? [[end, partner]] : []
  })
}

/** The app's stored links from the table an end stands on to the table it points to. */
const storedLinksAt = (end: End): readonly AppField[] =>
  (end.place.target?.fields ?? []).filter(
    (field) => isStoredLink(field) && linkedTableOf(field) === end.to
  )

/** How many links the app has between two of its tables, a pair stored on both sides counted once. */
const linksBetween = (relation: Relation): number => {
  const [first] = relation
  const { target } = first.place
  const other = relation.map((end) => end.place).find((place) => place.name === first.to)
  const here = storedLinksAt(first)
  const there = (other?.target?.fields ?? []).filter(
    (field) =>
      isStoredLink(field) &&
      linkedTableOf(field) === target?.name &&
      !here.some((one) => one.entry['reciprocalField'] === field.name)
  )
  return here.length + there.length
}

/** A relation settled on one end: the key of that end, and the app's link it fills. */
interface Settled {
  readonly end: End
  readonly relation: Relation
  readonly target: AppField
}

const useOf = (end: End, target: AppField): string =>
  linkKey(end.place.source.sourceId, target.name)

/** What a decision recorded for a relation, when the app still has that link. */
const byDecision = (relation: Relation): readonly Settled[] =>
  relation
    .flatMap((end) => {
      const into = end.place.decision?.fields[end.field.name]
      const target = storedLinksAt(end).find((field) => field.name === into)
      return target === undefined ? [] : [{ end, relation, target }]
    })
    .slice(0, 1)

const tablesOf = (relation: Relation): string => {
  const [{ place, to, field }] = relation
  return [place.source.sourceId, linkTargetOf(field) ?? to].toSorted().join('\u0000')
}

/** The app's one link between two different tables, when the source has one too. */
const byTarget = (relation: Relation, all: readonly Relation[]): readonly Settled[] => {
  const [first] = relation
  const alone =
    first.place.name !== first.to &&
    all.filter((other) => tablesOf(other) === tablesOf(relation)).length === 1 &&
    linksBetween(relation) === 1
  if (!alone) return []
  return relation
    .flatMap((end) => storedLinksAt(end).map((target) => ({ end, relation, target })))
    .slice(0, 1)
}

interface NameMatch extends Settled {
  readonly own: boolean
}

/** The links an end's name says it is: by an own name when any does, else by a word. */
const namesakes = (end: End, free: readonly AppField[]) => {
  const key = matchKeyOf(end.field.name)
  const own = free.filter((field) => isNamed(field.own, end.field.name))
  return own.length > 0
    ? { own: true, fields: own }
    : { own: false, fields: free.filter((field) => field.words.has(key)) }
}

/** The relations whose name says which link they are, the own names first, each link filled once. */
const byName = (relations: readonly Relation[], used: ReadonlySet<string>): readonly Settled[] => {
  const matches = relations.flatMap((relation): readonly NameMatch[] =>
    relation
      .flatMap((end) => {
        const free = storedLinksAt(end).filter((field) => !used.has(useOf(end, field)))
        const { own, fields } = namesakes(end, free)
        const [target] = fields
        return target !== undefined && fields.length === 1 ? [{ end, relation, target, own }] : []
      })
      .slice(0, 1)
  )
  const ranked = [...matches.filter((one) => one.own), ...matches.filter((one) => !one.own)]
  return ranked.filter(
    (one, index) =>
      ranked.findIndex((other) => useOf(other.end, other.target) === useOf(one.end, one.target)) ===
      index
  )
}

/** The app links already filled, each as the list and the link. */
const usedBy = (settled: readonly Settled[]) =>
  new Set(settled.map((one) => useOf(one.end, one.target)))

/**
 * Place every source link that stands on, or points to, a table of the app.
 *
 * @param links - the shape of each source link (`pairLinks`), by `linkKey`.
 * @returns the place of each end, by `linkKey`; a link between two lists of
 *   their own is not in it.
 */
export const placeLinks = (
  places: readonly TablePlace[],
  links: ReadonlyMap<string, LinkShape>
): ReadonlyMap<string, LinkPlace> => {
  const relations = relationsOf(places, links)
  const recorded = relations.flatMap(byDecision)
  const left = (settled: readonly Settled[]) => {
    const done = new Set(settled.map((one) => one.relation))
    return relations.filter((relation) => !done.has(relation))
  }
  const targeted = left(recorded)
    .flatMap((relation) => byTarget(relation, relations))
    .filter((one) => !usedBy(recorded).has(useOf(one.end, one.target)))
  const known = [...recorded, ...targeted]
  const settled = [...known, ...byName(left(known), usedBy(known))]
  const used = usedBy(settled)
  return new Map([
    ...settled.flatMap(({ end, relation, target }) =>
      relation.map((one): readonly [string, LinkPlace] =>
        one === end ? [one.key, { kind: 'link', target }] : [one.key, { kind: 'far-side' }]
      )
    ),
    ...left(settled)
      .filter((relation) => relation.some((end) => end.place.target !== undefined))
      .flatMap((relation) =>
        relation.map((end): readonly [string, LinkPlace] => [
          end.key,
          {
            kind: 'own',
            couldBe: storedLinksAt(end).filter((field) => !used.has(useOf(end, field))),
          },
        ])
      ),
  ])
}
