/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Two kinds of thing the app shows under the same name, told apart by what
 * each belongs to: "Lines of Quotes" and "Lines of Invoices".
 *
 * A thing belongs to the first other kind of thing it links to, many to one;
 * with none, to the page that lists it. When that does not tell it from the
 * others, it is called as it is stored, in words. The shared name still names
 * it, so an operation given that name alone finds several and asks which. A
 * name only one kind of thing has is left as it is. Pure.
 */

import {
  isSameBusinessName,
  pluralOf,
  singularOf,
} from '@/domain/kernel/matching/business-name-match'
import { humanize } from './edit-operation-app-words-service'
import type { EntityPart } from './edit-operation-app-parts-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'

/** Something a kind of thing may belong to: its name in an answer, and every word shown for it. */
interface Owner {
  readonly display: string
  readonly words: readonly string[]
}

/** The other kind of thing `entity` links to first, many to one. */
const linkedOwner = (entity: EntityPart, entities: readonly EntityPart[]): readonly Owner[] =>
  entity.fields
    .filter(
      ({ type, raw }) =>
        type === 'relationship' &&
        raw['relationType'] === 'many-to-one' &&
        raw['relatedTable'] !== entity.name
    )
    .flatMap(({ raw }) => entities.find(({ name }) => name === raw['relatedTable']) ?? [])
    .slice(0, 1)
    .map(({ display, shown }) => ({ display, words: shown.flat() }))

/** The page that lists `entity`, unless it is called just as `entity` is. */
const listingPage = (entity: EntityPart, pages: readonly ScreenPart[]): readonly Owner[] =>
  pages
    .filter(
      ({ shows, display }) => shows.has(entity.name) && !isSameBusinessName(display, entity.display)
    )
    .slice(0, 1)
    .map(({ display, shown }) => ({ display, words: shown.flat() }))

/** Every way of saying that something called one of `names` belongs to `owner`. */
const waysToSay = (names: readonly string[], owner: Owner): readonly string[] => [
  ...new Set(
    names.flatMap((name) =>
      owner.words.flatMap((word) => ['of', 'de', 'des'].map((small) => `${name} ${small} ${word}`))
    )
  ),
]

const namesNothingElse = (
  owner: Owner | undefined,
  others: readonly (Owner | undefined)[]
): owner is Owner =>
  owner !== undefined &&
  others.every((other) => other === undefined || !isSameBusinessName(other.display, owner.display))

/** `entity` called by what it belongs to, or as it is stored. */
const calledBy = (entity: EntityPart, owner: Owner | undefined, small: string): EntityPart => {
  const one = entity.label ?? singularOf(entity.display)
  const display =
    owner === undefined ? humanize(entity.name) : `${entity.display} ${small} ${owner.display}`
  return {
    ...entity,
    display: owner === undefined ? pluralOf(display) : display,
    label: owner === undefined ? singularOf(display) : `${one} ${small} ${owner.display}`,
    shown: [
      [display, ...(owner === undefined ? [] : waysToSay(entity.shown.flat(), owner))],
      ...entity.shown,
    ],
    isToldApart: true,
  }
}

/**
 * `entities`, each name one of them alone has left as it is, the others told
 * apart. `language` is the one the app opens in: "Lignes de Devis" in French.
 */
export const toldApart = (
  entities: readonly EntityPart[],
  pages: readonly ScreenPart[],
  language: string | undefined
): readonly EntityPart[] => {
  const small = language?.toLowerCase().startsWith('fr') === true ? 'de' : 'of'
  return entities.map((entity) => {
    const others = entities.filter(
      (other) => other !== entity && isSameBusinessName(other.display, entity.display)
    )
    if (others.length === 0) return entity
    const [linked] = linkedOwner(entity, entities)
    if (
      namesNothingElse(
        linked,
        others.map((other) => linkedOwner(other, entities)[0])
      )
    )
      return calledBy(entity, linked, small)
    const [page] = linked === undefined ? listingPage(entity, pages) : []
    return namesNothingElse(
      page,
      others.map((other) => listingPage(other, pages)[0])
    )
      ? calledBy(entity, page, small)
      : calledBy(entity, undefined, small)
  })
}
