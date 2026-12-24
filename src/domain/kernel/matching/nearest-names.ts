/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { editDistance } from '@/domain/kernel/config-parsing/key-suggestion'

/**
 * The served names nearest to a name that matched none, nearest first.
 *
 * Each candidate is a full name and the part after its prefix (`config_read`
 * of `field-notes_config_read`). The asked name is compared on that part
 * FIRST, so a name under another prefix finds its own: `studio_add_field`
 * ends in `_add_field` and finds `alder-and-pine_add_field` at distance zero.
 * Then on the same number of trailing `_` parts (`config_raed` against
 * `config_read`), then on the whole name; ties keep the candidates' order.
 */

/** One name that could have been meant. */
export interface NamedCandidate {
  readonly name: string
  /** The part after the prefix every candidate of this kind carries. */
  readonly suffix: string
}

/** The last `count` `_`-separated parts of `name`. */
const trailingParts = (name: string, count: number): string =>
  name.split('_').slice(-count).join('_')

/** How far `asked` is from `candidate`: `0` when it ends with the candidate's own part. */
const distanceTo = (asked: string, candidate: NamedCandidate): number => {
  const wanted = asked.toLowerCase()
  const suffix = candidate.suffix.toLowerCase()
  if (wanted === suffix || wanted.endsWith(`_${suffix}`)) return 0
  const tail = trailingParts(wanted, suffix.split('_').length)
  return Math.min(editDistance(tail, suffix), editDistance(wanted, candidate.name.toLowerCase()))
}

/** At most `max` candidate names, nearest to `asked` first. */
export const nearestNames = (
  asked: string,
  candidates: ReadonlyArray<NamedCandidate>,
  max: number
): ReadonlyArray<string> =>
  candidates
    .map((candidate, index) => ({
      name: candidate.name,
      distance: distanceTo(asked, candidate),
      whole: editDistance(asked.toLowerCase(), candidate.name.toLowerCase()),
      index,
    }))
    .toSorted((a, b) => a.distance - b.distance || a.whole - b.whole || a.index - b.index)
    .slice(0, max)
    .map((ranked) => ranked.name)
