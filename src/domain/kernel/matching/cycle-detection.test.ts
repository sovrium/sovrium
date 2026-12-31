/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { detectCycles, nodesOnCycles, stronglyConnectedComponents } from './cycle-detection'

describe('detectCycles', () => {
  test('should detect no cycles in empty graph', () => {
    const graph = new Map<string, ReadonlyArray<string>>()
    const result = detectCycles(graph)
    expect(result).toEqual([])
  })

  test('should detect no cycles in acyclic graph', () => {
    const graph = new Map([
      ['A', ['B']],
      ['B', ['C']],
      ['C', []],
    ])
    const result = detectCycles(graph)
    expect(result).toEqual([])
  })

  test('should detect simple cycle (A -> B -> A)', () => {
    const graph = new Map([
      ['A', ['B']],
      ['B', ['A']],
    ])
    const result = detectCycles(graph)
    expect(result.length).toBeGreaterThan(0)
    expect(result.includes('A')).toBe(true)
    expect(result.includes('B')).toBe(true)
  })

  test('should detect three-node cycle (A -> B -> C -> A)', () => {
    const graph = new Map([
      ['A', ['B']],
      ['B', ['C']],
      ['C', ['A']],
    ])
    const result = detectCycles(graph)
    expect(result.length).toBeGreaterThan(0)
    expect(result.includes('A')).toBe(true)
    expect(result.includes('B')).toBe(true)
    expect(result.includes('C')).toBe(true)
  })

  test('should detect self-referencing cycle (A -> A)', () => {
    const graph = new Map([['A', ['A']]])
    const result = detectCycles(graph)
    expect(result).toEqual(['A'])
  })

  test('should detect cycle in complex graph with branches', () => {
    const graph = new Map([
      ['A', ['B', 'D']],
      ['B', ['C']],
      ['C', ['A']], // Cycle: A -> B -> C -> A
      ['D', ['E']],
      ['E', []], // No cycle in this branch
    ])
    const result = detectCycles(graph)
    expect(result.length).toBeGreaterThan(0)
    expect(result.includes('A')).toBe(true)
    expect(result.includes('B')).toBe(true)
    expect(result.includes('C')).toBe(true)
  })

  test('should detect cycle nodes when traversing from non-cycle node', () => {
    const graph = new Map([
      ['A', ['B']],
      ['B', ['C']],
      ['C', ['B']], // Cycle: B -> C -> B
      ['D', ['E']],
      ['E', []],
    ])
    const result = detectCycles(graph)
    // When DFS starts from A and traverses to B->C->B, the cycle includes nodes in the path
    expect(result.includes('B')).toBe(true)
    expect(result.includes('C')).toBe(true)
    // A is included because it's part of the path when the cycle is discovered
    expect(result.includes('A')).toBe(true)
    // D and E are in a separate branch with no cycle
    expect(result.includes('D')).toBe(false)
    expect(result.includes('E')).toBe(false)
  })

  test('should detect cycle with missing dependencies (edges to non-existent nodes)', () => {
    const graph = new Map([
      ['A', ['B', 'X']], // X doesn't exist in graph
      ['B', ['C']],
      ['C', ['A']],
    ])
    const result = detectCycles(graph)
    expect(result.length).toBeGreaterThan(0)
    expect(result.includes('A')).toBe(true)
    expect(result.includes('B')).toBe(true)
    expect(result.includes('C')).toBe(true)
  })

  test('should handle multiple independent cycles', () => {
    const graph = new Map([
      ['A', ['B']],
      ['B', ['A']], // Cycle 1: A -> B -> A
      ['C', ['D']],
      ['D', ['C']], // Cycle 2: C -> D -> C
    ])
    const result = detectCycles(graph)
    // Should detect at least one cycle (the algorithm returns the first found)
    expect(result.length).toBeGreaterThan(0)
  })

  test('should handle diamond pattern without cycle', () => {
    const graph = new Map([
      ['A', ['B', 'C']],
      ['B', ['D']],
      ['C', ['D']],
      ['D', []],
    ])
    const result = detectCycles(graph)
    expect(result).toEqual([])
  })

  test('should handle nodes with no outgoing edges', () => {
    const graph = new Map([
      ['A', []],
      ['B', []],
      ['C', []],
    ])
    const result = detectCycles(graph)
    expect(result).toEqual([])
  })

  test('should detect cycle in larger graph (5 nodes)', () => {
    const graph = new Map([
      ['A', ['B']],
      ['B', ['C']],
      ['C', ['D']],
      ['D', ['E']],
      ['E', ['A']], // Cycle: A -> B -> C -> D -> E -> A
    ])
    const result = detectCycles(graph)
    expect(result.length).toBe(5)
    expect(result.includes('A')).toBe(true)
    expect(result.includes('B')).toBe(true)
    expect(result.includes('C')).toBe(true)
    expect(result.includes('D')).toBe(true)
    expect(result.includes('E')).toBe(true)
  })

  test('should handle graph with multiple dependencies per node', () => {
    const graph = new Map([
      ['A', ['B', 'C', 'D']],
      ['B', []],
      ['C', []],
      ['D', []],
    ])
    const result = detectCycles(graph)
    expect(result).toEqual([])
  })

  test('should detect cycle in graph with multiple dependencies and cycle', () => {
    const graph = new Map([
      ['A', ['B', 'C']],
      ['B', ['D']],
      ['C', ['D']],
      ['D', ['A']], // Cycle: A -> B -> D -> A (or A -> C -> D -> A)
    ])
    const result = detectCycles(graph)
    expect(result.length).toBeGreaterThan(0)
    expect(result.includes('A')).toBe(true)
    expect(result.includes('D')).toBe(true)
  })
})

/**
 * The recursive walk, kept as the oracle of the order: the explicit stack must
 * name a circle's nodes exactly as it does.
 */
const recursiveDetectCycles = (
  dependencyGraph: ReadonlyMap<string, ReadonlyArray<string>>
): ReadonlyArray<string> => {
  const visited = new Set<string>()
  const onPath = new Set<string>()
  const circle = new Set<string>()
  const visit = (node: string): boolean => {
    if (onPath.has(node)) {
      circle.add(node)
      return true
    }
    if (visited.has(node)) return false
    visited.add(node)
    onPath.add(node)
    const found = (dependencyGraph.get(node) ?? []).some(
      (dependency) => dependencyGraph.has(dependency) && visit(dependency)
    )
    onPath.delete(node)
    if (found && !circle.has(node)) circle.add(node)
    return found
  }
  return [...dependencyGraph.keys()].some((node) => visit(node)) ? [...circle] : []
}

/** A deterministic generator, so a graph is the same on every run. */
const seeded = (seed: number): (() => number) => {
  const state = { value: seed }
  return () => {
    state.value = (state.value * 1_103_515_245 + 12_345) % 2_147_483_648
    return state.value / 2_147_483_648
  }
}

const node = (index: number): string => `f${index}`

/** A chain of `size` nodes, each depending on the next; closed, the last depends on the first. */
const chain = (size: number, closed: boolean): ReadonlyMap<string, ReadonlyArray<string>> =>
  new Map(
    Array.from({ length: size }, (_, index) => [
      node(index),
      index < size - 1 ? [node(index + 1)] : closed ? [node(0)] : [],
    ])
  )

describe('detectCycles: deep graphs, walked without recursion', () => {
  test('answers nothing on a 50,000-node chain', () => {
    const started = performance.now()
    expect(detectCycles(chain(50_000, false))).toEqual([])
    expect(performance.now() - started).toBeLessThan(2000)
  })

  test('names a 50,000-node circle, the repeated node first then each node back to the start', () => {
    const started = performance.now()
    const result = detectCycles(chain(50_000, true))
    expect(performance.now() - started).toBeLessThan(2000)
    expect(result).toEqual([
      node(0),
      ...Array.from({ length: 49_999 }, (_, index) => node(49_999 - index)),
    ])
  })

  test('orders 2,000-node circles as the recursive walk did', () => {
    const size = 2000
    const random = seeded(7)
    const chords: ReadonlyMap<string, ReadonlyArray<string>> = new Map(
      Array.from({ length: size }, (_, index) => [
        node(index),
        [
          ...Array.from({ length: 3 }, () => node(Math.floor(random() * size))),
          node((index + 1) % size),
        ],
      ])
    )
    const tail: ReadonlyMap<string, ReadonlyArray<string>> = new Map(
      Array.from({ length: size }, (_, index) => [
        node(index),
        [node(index < 1500 ? index + 1 : 1500 + ((index - 1499) % 500))],
      ])
    )
    const later = seeded(11)
    const acyclicButOne: ReadonlyMap<string, ReadonlyArray<string>> = new Map(
      Array.from({ length: size }, (_, index) => [
        node(index),
        [
          ...Array.from({ length: 2 }, () => index + 1 + Math.floor(later() * (size - index)))
            .filter((target) => target < size)
            .map(node),
          ...(index === size - 1 ? [node(0)] : []),
        ],
      ])
    )
    expect(detectCycles(chain(size, true))).toEqual([
      node(0),
      ...Array.from({ length: size - 1 }, (_, index) => node(size - 1 - index)),
    ])
    for (const graph of [chain(size, true), chords, tail, acyclicButOne]) {
      const expected = recursiveDetectCycles(graph)
      expect(expected.length).toBeGreaterThan(0)
      expect(detectCycles(graph)).toEqual(expected)
    }
  })
})

const sorted = (groups: ReadonlyArray<ReadonlyArray<string>>) =>
  groups.map((group) => [...group].toSorted()).toSorted((a, b) => a[0]!.localeCompare(b[0]!))

describe('stronglyConnectedComponents', () => {
  test('groups the nodes that reach each other, each node once', () => {
    const graph = new Map([
      ['A', ['B']],
      ['B', ['C']],
      ['C', ['A', 'D']],
      ['D', ['E']],
      ['E', ['D']],
      ['F', ['A']],
    ])
    expect(sorted(stronglyConnectedComponents(graph))).toEqual([['A', 'B', 'C'], ['D', 'E'], ['F']])
  })

  test('reads a chain of tens of thousands of nodes without exhausting the call stack', () => {
    const length = 50_000
    const graph = new Map(
      Array.from(
        { length },
        (_, i) => [`n${i}`, i === length - 1 ? ['n0'] : [`n${i + 1}`]] as const
      )
    )
    expect(stronglyConnectedComponents(graph)).toHaveLength(1)
  })
})

describe('nodesOnCycles', () => {
  test('names the nodes of a cycle and of a self-reference, and no other', () => {
    const graph = new Map([
      ['A', ['B']],
      ['B', ['A', 'C']],
      ['C', ['D']],
      ['D', []],
      ['E', ['E']],
    ])
    expect([...nodesOnCycles(graph)].toSorted()).toEqual(['A', 'B', 'E'])
  })
})
