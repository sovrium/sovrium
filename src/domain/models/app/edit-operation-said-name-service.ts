/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The names a person may have said, and what they name.
 *
 * She says "the bills page", "la liste des clients" or "Bills": the article and
 * the word for the kind of part stand beside the name. A name is looked for as
 * it was said first, so an app that has a "Price list" finds it, then without
 * what stands beside it. Of the names a thing has, the ones the app shows come
 * before the one it is stored under. Pure.
 */

import {
  isSameBusinessName,
  normalizeBusinessName,
} from '@/domain/kernel/matching/business-name-match'

/** The names of one thing, the ones that say it best in the first list. */
export type NameTiers = readonly (readonly string[])[]

/** The small words that open a name, in English and in French, accents dropped. */
const ARTICLES: ReadonlySet<string> = new Set([
  ...['the', 'a', 'an', 'my', 'our'],
  ...['le', 'la', 'les', 'l', 'un', 'une', 'des', 'mes', 'nos'],
])

/** The small words between "page" and the name: "page des appels", "list of deals". */
const JOINS: ReadonlySet<string> = new Set(['of', 'for', 'de', 'du', 'des', 'd', 'la', 'l', 'les'])

/** What a word beside a name says the name is. */
export type PartSaid = 'page' | 'detail' | 'form' | 'list'

const PART_WORDS: Readonly<Record<string, PartSaid>> = {
  page: 'page',
  list: 'list',
  liste: 'list',
  field: 'detail',
  detail: 'detail',
  champ: 'detail',
  form: 'form',
  formulaire: 'form',
}

const withoutFirst = (words: readonly string[], small: ReadonlySet<string>): readonly string[] =>
  words.length > 1 && small.has(words[0] ?? '') ? withoutFirst(words.slice(1), small) : words

/** The name without the word for the kind of part at either end of it, and that word. */
const withoutPart = (
  words: readonly string[]
): { readonly words: readonly string[]; readonly part: PartSaid } | undefined => {
  if (words.length < 2) return undefined
  const opening = PART_WORDS[words[0] ?? '']
  if (opening !== undefined) return { words: withoutFirst(words.slice(1), JOINS), part: opening }
  const closing = PART_WORDS[words.at(-1) ?? '']
  return closing === undefined ? undefined : { words: words.slice(0, -1), part: closing }
}

/** The names `said` may mean, as said first, each with the kind of part the person named, if any. */
export const namesSaid = (
  said: string
): readonly { readonly name: string; readonly part?: PartSaid }[] => {
  const words = normalizeBusinessName(said).split(' ')
  const bare = withoutFirst(words, ARTICLES)
  const beside = withoutPart(bare)
  return [
    { name: said },
    ...(bare.length < words.length ? [{ name: bare.join(' ') }] : []),
    ...(beside === undefined ? [] : [{ name: beside.words.join(' '), part: beside.part }]),
  ]
}

/** The things exactly called `name`, by the first list of names that has it. */
export const calledExactly = <Thing>(
  things: readonly Thing[],
  name: string,
  namesOf: (thing: Thing) => NameTiers
): readonly Thing[] => {
  const depth = Math.max(0, ...things.map((thing) => namesOf(thing).length))
  return (
    Array.from({ length: depth }, (_, tier) =>
      things.filter((thing) =>
        (namesOf(thing)[tier] ?? []).some((known) => isSameBusinessName(name, known))
      )
    ).find((found) => found.length > 0) ?? []
  )
}

/** The things `said` names: as said, else without the small words beside the name. */
export const calledAs = <Thing>(
  things: readonly Thing[],
  said: string,
  namesOf: (thing: Thing) => NameTiers
): readonly Thing[] =>
  namesSaid(said)
    .map(({ name }) => calledExactly(things, name, namesOf))
    .find((found) => found.length > 0) ?? []

/** Whether `name` holds the words of `said`, in order, as whole words, for one or for several. */
export const holdsName = (name: string, said: string): boolean => {
  const words = normalizeBusinessName(name).split(' ')
  const wanted = normalizeBusinessName(said).split(' ')
  return words.some(
    (_, at) =>
      at + wanted.length <= words.length &&
      wanted.every((word, index) => isSameBusinessName(word, words[at + index] ?? ''))
  )
}
