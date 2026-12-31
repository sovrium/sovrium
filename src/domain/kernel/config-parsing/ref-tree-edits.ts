/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What to do to one JSON-shaped tree for it to become another, as small edits
 * in the order they can be made: a value set, a key added, an item inserted, an
 * entry taken out. `yaml-tree-edit.ts` makes each on the text the tree is
 * written in, so what does not differ is never touched. Pure.
 */

import { isRecord } from './plain-object'
import { alignLists, sameTree, type Pointer, type PointerStep } from './ref-tree-compare'
import { includeOf } from './ref-write-back'

/** One difference, where it is written: `at` is the list or the mapping holding it. */
export type TreeEdit =
  | {
      readonly kind: 'set'
      readonly at: Pointer
      readonly step: PointerStep
      readonly value: unknown
    }
  | { readonly kind: 'add'; readonly at: Pointer; readonly key: string; readonly value: unknown }
  | {
      readonly kind: 'insert'
      readonly at: Pointer
      readonly index: number
      readonly value: unknown
    }
  | { readonly kind: 'remove'; readonly at: Pointer; readonly step: PointerStep }

/** The value at `at` replaced whole; nothing can replace the document itself. */
const replacing = (at: Pointer, value: unknown): readonly TreeEdit[] | undefined => {
  const step = at.at(-1)
  return step === undefined ? undefined : [{ kind: 'set', at: at.slice(0, -1), step, value }]
}

const allOf = (
  parts: readonly (readonly TreeEdit[] | undefined)[]
): readonly TreeEdit[] | undefined =>
  parts.includes(undefined) ? undefined : parts.flatMap((part) => part ?? [])

type Mapping = Readonly<Record<string, unknown>>

const mappingEdits = (
  old: Mapping,
  next: Mapping,
  at: Pointer
): readonly TreeEdit[] | undefined => {
  const kept = Object.keys(old).filter((key) => Object.hasOwn(next, key))
  if (kept.length === 0) return replacing(at, next)
  return allOf([
    ...kept.map((key) => editsBetween(old[key], next[key], [...at, key])),
    Object.keys(next)
      .filter((key) => !Object.hasOwn(old, key))
      .map((key) => ({ kind: 'add', at, key, value: next[key] }) as const),
    Object.keys(old)
      .filter((key) => !Object.hasOwn(next, key))
      .map((key) => ({ kind: 'remove', at, step: key }) as const),
  ])
}

/** The edits of a list, in an order that keeps each index true when its turn comes. */
const listEdits = (
  old: readonly unknown[],
  next: readonly unknown[],
  at: Pointer
): readonly TreeEdit[] | undefined => {
  const pairs = alignLists(old, next).toSorted(([a], [b]) => a - b)
  const isInOrder = pairs.every(([, right], index) => right > (pairs[index - 1]?.[1] ?? -1))
  if (pairs.length === 0 || !isInOrder) return replacing(at, next)
  return allOf([
    ...pairs.map(([left, right]) => editsBetween(old[left], next[right], [...at, left])),
    old
      .flatMap((_, index) => (pairs.some(([left]) => left === index) ? [] : [index]))
      .toReversed()
      .map((step) => ({ kind: 'remove', at, step }) as const),
    next.flatMap((value, index) =>
      pairs.some(([, right]) => right === index)
        ? []
        : [{ kind: 'insert', at, index, value } as const]
    ),
  ])
}

/**
 * The edits that make `old` read as `next`, each true once the ones before it
 * are made; `undefined` when the document itself becomes something else.
 *
 * @param old - the tree as it is.
 * @param next - the tree it is to be.
 * @param at - where both stand, for a part of a document.
 */
export const editsBetween = (
  old: unknown,
  next: unknown,
  at: Pointer = []
): readonly TreeEdit[] | undefined => {
  if (sameTree(old, next)) return []
  // An include is one value: nothing of what stood there is a part of it.
  if ([old, next].some((node) => includeOf(node) !== undefined)) return replacing(at, next)
  if (Array.isArray(old) && Array.isArray(next) && old.length > 0 && next.length > 0)
    return listEdits(old, next, at)
  if (isRecord(old) && isRecord(next)) return mappingEdits(old, next, at)
  return replacing(at, next)
}
