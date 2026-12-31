/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeCriticalPath, type TimelineEdge } from './timeline-critical-path'
import type { TimelineItem } from './timeline-compute'

const DAY = 86_400_000

/** A bar from day `from` to day `to`. */
const bar = (id: string, from: number, to: number): TimelineItem => ({
  id,
  label: id,
  start: from * DAY,
  end: to * DAY,
  kind: 'bar',
  dependsOn: [],
})

const edge = (fromId: string, toId: string): TimelineEdge => ({ fromId, toId })

const sorted = (set: ReadonlySet<string>): readonly string[] => [...set].sort()

describe('computeCriticalPath', () => {
  test('a chain is critical end to end', () => {
    const path = computeCriticalPath(
      [bar('a', 0, 2), bar('b', 3, 5), bar('c', 6, 9)],
      [edge('a', 'b'), edge('b', 'c')]
    )
    expect(sorted(path.items)).toEqual(['a', 'b', 'c'])
    expect(sorted(path.links)).toEqual(['a:b', 'b:c'])
  })

  test('a diamond goes back through the branch ending latest', () => {
    const path = computeCriticalPath(
      [bar('a', 0, 1), bar('b', 2, 4), bar('c', 2, 7), bar('d', 8, 9)],
      [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')]
    )
    expect(sorted(path.items)).toEqual(['a', 'c', 'd'])
    expect(sorted(path.links)).toEqual(['a:c', 'c:d'])
  })

  test('tied predecessors and tied last records are all on the path', () => {
    const path = computeCriticalPath(
      [bar('a', 0, 4), bar('b', 1, 4), bar('c', 5, 9), bar('d', 6, 9)],
      [edge('a', 'c'), edge('b', 'c')]
    )
    expect(sorted(path.items)).toEqual(['a', 'b', 'c', 'd'])
    expect(sorted(path.links)).toEqual(['a:c', 'b:c'])
  })

  test('a loop ends where it began: each record walked once, its closing link kept', () => {
    const path = computeCriticalPath(
      [bar('a', 0, 3), bar('b', 1, 5), bar('c', 2, 9)],
      [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')]
    )
    expect(sorted(path.items)).toEqual(['a', 'b', 'c'])
    expect(sorted(path.links)).toEqual(['a:b', 'b:c', 'c:a'])
  })

  test('a self-link is ignored', () => {
    const path = computeCriticalPath([bar('a', 0, 3), bar('b', 4, 9)], [edge('b', 'b')])
    expect(sorted(path.items)).toEqual(['b'])
    expect(sorted(path.links)).toEqual([])
  })

  test('disconnected components: only the one ending last is critical', () => {
    const path = computeCriticalPath(
      [bar('a', 0, 2), bar('b', 3, 4), bar('x', 0, 5), bar('y', 6, 9)],
      [edge('a', 'b'), edge('x', 'y')]
    )
    expect(sorted(path.items)).toEqual(['x', 'y'])
    expect(sorted(path.links)).toEqual(['x:y'])
  })

  test('a connector to a record not drawn takes no part', () => {
    const path = computeCriticalPath([bar('b', 3, 9)], [edge('hidden', 'b')])
    expect(sorted(path.items)).toEqual(['b'])
    expect(sorted(path.links)).toEqual([])
  })

  test('nothing drawn, nothing critical', () => {
    const path = computeCriticalPath([], [])
    expect(path.items.size).toBe(0)
    expect(path.links.size).toBe(0)
  })

  test('finds the latest end among 200,000 records without spreading them into one call', () => {
    const many = Array.from({ length: 200_000 }, (_, index) => bar(`r${index}`, index, index + 1))
    expect(sorted(computeCriticalPath(many, []).items)).toEqual(['r199999'])
  })
})
