/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  branchThrough,
  currentBranch,
  currentLeaf,
  nextInstant,
  pathTo,
  siblingsLookup,
} from './conversation-branch-service'

const at = (ms: number): Date => new Date(1_700_000_000_000 + ms)

/**
 * q1 → a1 (the original turn), q2 → a2 (q1 edited), a3 (a2 regenerated).
 */
const TREE = [
  { id: 'q1', parentId: null, createdAt: at(0) },
  { id: 'a1', parentId: 'q1', createdAt: at(1) },
  { id: 'q2', parentId: null, createdAt: at(10) },
  { id: 'a2', parentId: 'q2', createdAt: at(11) },
  { id: 'a3', parentId: 'q2', createdAt: at(20) },
]

const ids = (nodes: ReadonlyArray<{ readonly id: string }> | undefined) =>
  nodes?.map((node) => node.id)

describe('currentBranch', () => {
  test('follows the newest child at every level', () => {
    expect(ids(currentBranch(TREE))).toEqual(['q2', 'a3'])
  })

  test('holds an answer regenerated under an older alternative, with its whole path', () => {
    // a1 regenerated while the reader paged back to q1: a4 is the newest message,
    // though q1 is older than q2.
    const regenerated = [...TREE, { id: 'a4', parentId: 'q1', createdAt: at(30) }]
    expect(ids(currentBranch(regenerated))).toEqual(['q1', 'a4'])
    expect(currentLeaf(regenerated)?.id).toBe('a4')
  })

  test('continues below the newest message when a same-instant tie leaves it above a leaf', () => {
    // Written before 0.22: question and answer share one instant, the answer's id first.
    const tied = [
      { id: 'q9', parentId: null, createdAt: at(0) },
      { id: 'a0', parentId: 'q9', createdAt: at(0) },
    ]
    expect(ids(currentBranch(tied))).toEqual(['q9', 'a0'])
  })

  test('is empty for an empty conversation', () => {
    expect(currentBranch([])).toEqual([])
  })

  test('ends on a parent cycle instead of looping', () => {
    const cyclic = [
      { id: 'x', parentId: null, createdAt: at(0) },
      { id: 'y', parentId: 'x', createdAt: at(1) },
      { id: 'x2', parentId: 'y', createdAt: at(2) },
    ]
    expect(ids(currentBranch(cyclic))).toEqual(['x', 'y', 'x2'])
  })
})

describe('branchThrough', () => {
  test('reads an older sibling with the rest of its branch', () => {
    expect(ids(branchThrough(TREE, 'q1'))).toEqual(['q1', 'a1'])
    expect(ids(branchThrough(TREE, 'a2'))).toEqual(['q2', 'a2'])
  })

  test('is undefined for a message the conversation does not hold', () => {
    expect(branchThrough(TREE, 'nope')).toBeUndefined()
  })
})

describe('siblingsLookup', () => {
  test('lists the alternatives oldest first, the message included', () => {
    const siblingsOf = siblingsLookup(TREE)
    expect(ids(siblingsOf(TREE[4]!))).toEqual(['a2', 'a3'])
    expect(ids(siblingsOf(TREE[0]!))).toEqual(['q1', 'q2'])
  })
})

describe('currentLeaf', () => {
  test('is the last message of the current branch', () => {
    expect(currentLeaf(TREE)?.id).toBe('a3')
    expect(currentLeaf([])).toBeUndefined()
  })
})

describe('nextInstant', () => {
  test('sorts after every message even when the clock has not moved', () => {
    expect(nextInstant(TREE, at(5).getTime())).toBe(at(21).getTime())
  })

  test('is now when now is already later', () => {
    expect(nextInstant(TREE, at(100).getTime())).toBe(at(100).getTime())
  })
})

describe('pathTo', () => {
  test('is the path from the first message down to the message', () => {
    expect(ids(pathTo(TREE, 'a2'))).toEqual(['q2', 'a2'])
  })

  test('is empty for a new first message and for an unknown id', () => {
    expect(pathTo(TREE, null)).toEqual([])
    expect(pathTo(TREE, 'nope')).toEqual([])
  })
})
