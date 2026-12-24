/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A browser agent's goal as written: the words of the config, and the
 * template expressions that insert values into them. The engine sends the
 * words as the instruction and each inserted value apart, as data, so a value
 * cannot add a line to the instruction.
 *
 * An expression is a `{{…}}`; a block (`{{#each …}}…{{/each}}`, `{{#if …}}`…)
 * is one expression, everything between its opening and its closing included,
 * since what it inserts is decided by the data. Pure.
 */

/** One piece of a written goal: words of the config, or an expression inserting a value. */
export type GoalPiece =
  | { readonly kind: 'words'; readonly text: string }
  | { readonly kind: 'value'; readonly expression: string }

const TAG = /\{\{[\s\S]*?\}\}/g

/** The name a block tag opens or closes, `undefined` for any other tag. */
const blockOf = (tag: string): { readonly opens: boolean; readonly name: string } | undefined => {
  const match = /^\{\{~?\s*([#/])\s*([^\s}~]+)/.exec(tag)
  if (match === null) return undefined
  return { opens: match[1] === '#', name: match[2] ?? '' }
}

/** Where the block opened by the tag at `index` of `tags` closes (its own index when unclosed). */
const closingOf = (
  tags: readonly { readonly tag: string; readonly at: number }[],
  index: number
): number => {
  const step = (i: number, depth: number): number => {
    const current = tags[i]
    if (current === undefined) return tags.length - 1
    const block = blockOf(current.tag)
    const next = block === undefined ? depth : depth + (block.opens ? 1 : -1)
    return next === 0 ? i : step(i + 1, next)
  }
  return step(index, 0)
}

/** The pieces of `goal`, in order; a goal with no expression is one piece of words. */
export const goalPieces = (goal: string): readonly GoalPiece[] => {
  const tags = [...goal.matchAll(TAG)].map((match) => ({ tag: match[0], at: match.index }))
  const collect = (from: number, tagIndex: number): readonly GoalPiece[] => {
    const tag = tags[tagIndex]
    if (tag === undefined) {
      const rest = goal.slice(from)
      return rest === '' ? [] : [{ kind: 'words', text: rest }]
    }
    const block = blockOf(tag.tag)
    const last = block?.opens === true ? closingOf(tags, tagIndex) : tagIndex
    const end = (tags[last]?.at ?? tag.at) + (tags[last]?.tag.length ?? tag.tag.length)
    const words: readonly GoalPiece[] =
      tag.at > from ? [{ kind: 'words', text: goal.slice(from, tag.at) }] : []
    return [
      ...words,
      { kind: 'value', expression: goal.slice(tag.at, end) },
      ...collect(end, last + 1),
    ]
  }
  return collect(0, 0)
}
