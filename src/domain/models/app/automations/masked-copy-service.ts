/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Two copies of one text, one of them with `***` where something was hidden: what the
 * whole one holds there. A run that started another keeps the masked copy on its row; the
 * run it started may hold the whole one.
 */

const MASK = '***'

/** Where each of `fixed` ends in `text`, read in their order; `undefined` when one is not there. */
const endsOf = (fixed: readonly string[], text: string): readonly number[] | undefined =>
  fixed.reduce<readonly number[] | undefined>((ends, part, at) => {
    if (ends === undefined) return undefined
    const from = ends.at(-1) ?? 0
    const last = at === fixed.length - 1
    const start = last ? text.length - part.length : text.indexOf(part, from)
    const stands = at === 0 ? text.startsWith(part) : start >= from && text.startsWith(part, start)
    return stands ? [...ends, (at === 0 ? 0 : start) + part.length] : undefined
  }, [])

/**
 * What stands in `text` at each `***` of `masked`; `undefined` when `masked` is not `text`
 * with something hidden in it, or says nothing of it but that all of it is.
 */
export const hiddenPartsOf = (masked: string, text: string): readonly string[] | undefined => {
  const fixed = masked.split(MASK)
  if (fixed.length < 2 || fixed.every((part) => part === '')) return undefined
  const ends = endsOf(fixed, text)
  if (ends === undefined) return undefined
  const parts = fixed
    .slice(1)
    .map((part, at) => text.slice(ends[at], (ends[at + 1] ?? 0) - part.length))
  return parts.every((part) => part !== '') ? parts : undefined
}

/** How much of `masked` is said: the longer, the surer it is a copy of a text it matches. */
export const saidLengthOf = (masked: string): number => masked.replaceAll(MASK, '').length
