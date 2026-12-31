/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The order a shuffled form is drawn in (`display.shuffle`). The random source
 * is handed in, so the arrangement is a pure function of it: the renderer draws
 * a new one at each visit, a test draws a fixed one.
 */

/** A number in `[0, 1)`, drawn anew at each call. */
export type RandomUnit = () => number

/** The items in a random order, each once. The input is left as it was. */
export const shuffled = <T>(items: ReadonlyArray<T>, random: RandomUnit): ReadonlyArray<T> =>
  items
    .map((item) => ({ item, key: random() }))
    .toSorted((a, b) => a.key - b.key)
    .map(({ item }) => item)

/** How one item of a shuffled list behaves. */
export interface ShuffleRules<T> {
  /** A section heading: it keeps its place, and no item moves across it. */
  readonly isSection: (item: T) => boolean
  /** An item that keeps its written place while the others move around it. */
  readonly keepsPlace: (item: T) => boolean
  /**
   * The group an item moves within, such as the step of a multi-step form: an
   * item only takes a place another item of its group held. One group when absent.
   */
  readonly groupOf?: (item: T) => string
}

/**
 * The items with every movable one shuffled among the movable places of its
 * own section and its own group (a step): a section heading and an item that
 * keeps its place stay where they are written, and no item leaves the section
 * it is written under or the step it belongs to.
 */
export function shuffleWithinSections<T>(
  items: ReadonlyArray<T>,
  rules: ShuffleRules<T>,
  random: RandomUnit
): ReadonlyArray<T> {
  const segments = items.reduce<ReadonlyArray<ReadonlyArray<T>>>(
    (acc, item) =>
      rules.isSection(item)
        ? [...acc, [item]]
        : [...acc.slice(0, -1), [...(acc.at(-1) ?? []), item]],
    [[]]
  )
  const fixed = (item: T): boolean => rules.isSection(item) || rules.keepsPlace(item)
  const groupOf = rules.groupOf ?? (() => '')
  return segments.flatMap((segment) => {
    const movable = segment.filter((item) => !fixed(item))
    const groups = [...new Set(movable.map(groupOf))]
    const drawn = new Map(
      groups.map((group) => [
        group,
        shuffled(
          movable.filter((item) => groupOf(item) === group),
          random
        ),
      ])
    )
    return segment.reduce<{
      readonly out: ReadonlyArray<T>
      readonly taken: ReadonlyMap<string, number>
    }>(
      (acc, item) => {
        if (fixed(item)) return { out: [...acc.out, item], taken: acc.taken }
        const group = groupOf(item)
        const at = acc.taken.get(group) ?? 0
        return {
          out: [...acc.out, drawn.get(group)?.[at] ?? item],
          taken: new Map([...acc.taken, [group, at + 1]]),
        }
      },
      { out: [], taken: new Map() }
    ).out
  })
}
