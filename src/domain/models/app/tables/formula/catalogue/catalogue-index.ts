/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Finding a catalogue entry by any of its spellings, in any letter case, and
 * the nearest spelling to one the catalogue does not know (sentence S1).
 */

import { CATALOGUE_SIGNATURES } from './catalogue-entries'
import type { CatalogueSignature } from './catalogue-signature'

const spellingsOf = (signature: CatalogueSignature): readonly string[] => [
  signature.name,
  ...signature.aliases,
]

/** Every spelling, lower-cased, to the entries it names (more than one for an overload). */
const BY_SPELLING: ReadonlyMap<string, readonly CatalogueSignature[]> = CATALOGUE_SIGNATURES.reduce<
  ReadonlyMap<string, readonly CatalogueSignature[]>
>((index, signature) => {
  const keys = [...new Set(spellingsOf(signature).map((spelling) => spelling.toLowerCase()))]
  return new Map([
    ...index,
    ...keys.map((key) => [key, [...(index.get(key) ?? []), signature]] as const),
  ])
}, new Map())

/** The entries a spelling names, in catalogue order; empty when it names none. */
export const catalogueEntriesFor = (spelling: string): readonly CatalogueSignature[] =>
  BY_SPELLING.get(spelling.toLowerCase()) ?? []

/** Every spelling the catalogue knows, as the catalogue writes it. */
const ALL_SPELLINGS: readonly string[] = CATALOGUE_SIGNATURES.flatMap(spellingsOf)

/** Levenshtein distance, bounded: answers `limit + 1` once the distance is past `limit`. */
const editDistance = (left: string, right: string, limit: number): number => {
  if (Math.abs(left.length - right.length) > limit) return limit + 1
  const first = Array.from({ length: right.length + 1 }, (_, index) => index)
  const last = [...left].reduce<readonly number[]>(
    (previous, character, row) =>
      [...right].reduce<readonly number[]>(
        (current, other, column) => [
          ...current,
          Math.min(
            (previous[column + 1] ?? 0) + 1,
            (current[column] ?? 0) + 1,
            (previous[column] ?? 0) + (character === other ? 0 : 1)
          ),
        ],
        [row + 1]
      ),
    first
  )
  return last.at(-1) ?? 0
}

/** A written name that is a catalogue spelling with one word added before or after it. */
const wrapsSpelling = (written: string, spelling: string): boolean =>
  spelling.length >= 3 && (written.startsWith(spelling) || written.endsWith(spelling))

/**
 * The catalogue spelling nearest to `written`, or `undefined` when none is
 * close: within two edits (any letter case), or the written name with one
 * word added to a spelling (`UPPERCASE` for `UPPER`). Ties go to the shorter
 * distance, then to the catalogue's order. The spelling is answered in the
 * letter case of `written` when that is all upper or all lower case.
 */
export const nearestSpelling = (written: string): string | undefined => {
  const lowered = written.toLowerCase()
  const scored = ALL_SPELLINGS.map((spelling) => {
    const candidate = spelling.toLowerCase()
    const distance = editDistance(lowered, candidate, 2)
    const score = distance <= 2 ? distance : wrapsSpelling(lowered, candidate) ? 3 : 99
    return { spelling, score, length: candidate.length }
  }).filter(({ score, spelling }) => score < 99 && spelling.toLowerCase() !== lowered)
  const best = scored.reduce<(typeof scored)[number] | undefined>(
    (winner, candidate) =>
      winner === undefined ||
      candidate.score < winner.score ||
      (candidate.score === winner.score &&
        candidate.score === 3 &&
        candidate.length > winner.length)
        ? candidate
        : winner,
    undefined
  )
  if (best === undefined) return undefined
  if (written === written.toUpperCase()) return best.spelling.toUpperCase()
  if (written === written.toLowerCase()) return best.spelling.toLowerCase()
  return best.spelling
}
