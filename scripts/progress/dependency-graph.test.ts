/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  buildDependencyGraph,
  topologicalSort,
  assignPriorities,
  computePriorities,
  DependencyCycleError,
  findCycle,
} from './dependency-graph'
import type { FeatureEntry, DependencyDeclaration, ParsedFeatures } from './features-parser'

function makeEntry(usId: string, phase: number, domain: string): FeatureEntry {
  return {
    usId,
    feature: usId,
    description: '',
    phase,
    priority: undefined,
    status: 'Specified',
    progress: undefined,
    line: 0,
    domain,
  }
}

function makeDep(domain: string, dependsOn: string[]): DependencyDeclaration {
  return { domain, dependsOn, line: 0 }
}

describe('buildDependencyGraph', () => {
  test('creates nodes for all entries', () => {
    const parsed: ParsedFeatures = {
      entries: [makeEntry('US-A', 0, 'DomainA'), makeEntry('US-B', 0, 'DomainB')],
      dependencies: [],
    }

    const graph = buildDependencyGraph(parsed)
    expect(graph.size).toBe(2)
    expect(graph.has('US-A')).toBe(true)
    expect(graph.has('US-B')).toBe(true)
  })

  test('adds dependency edges from domain-level declarations', () => {
    const parsed: ParsedFeatures = {
      entries: [makeEntry('US-A', 0, 'DomainA'), makeEntry('US-B', 0, 'DomainB')],
      dependencies: [makeDep('DomainB', ['US-A'])],
    }

    const graph = buildDependencyGraph(parsed)
    // US-B depends on US-A
    expect(graph.get('US-B')!.has('US-A')).toBe(true)
    // US-A depends on nothing
    expect(graph.get('US-A')!.size).toBe(0)
  })

  test('skips dependencies to unknown US-IDs', () => {
    const parsed: ParsedFeatures = {
      entries: [makeEntry('US-A', 0, 'DomainA')],
      dependencies: [makeDep('DomainA', ['US-NONEXISTENT'])],
    }

    const graph = buildDependencyGraph(parsed)
    expect(graph.get('US-A')!.size).toBe(0)
  })

  test('prevents self-dependencies', () => {
    const parsed: ParsedFeatures = {
      entries: [makeEntry('US-A', 0, 'DomainA')],
      dependencies: [makeDep('DomainA', ['US-A'])],
    }

    const graph = buildDependencyGraph(parsed)
    expect(graph.get('US-A')!.has('US-A')).toBe(false)
  })

  test('all features in a domain get the same dependency', () => {
    const parsed: ParsedFeatures = {
      entries: [
        makeEntry('US-DEP', 0, 'Base'),
        makeEntry('US-B1', 0, 'DomainB'),
        makeEntry('US-B2', 0, 'DomainB'),
      ],
      dependencies: [makeDep('DomainB', ['US-DEP'])],
    }

    const graph = buildDependencyGraph(parsed)
    expect(graph.get('US-B1')!.has('US-DEP')).toBe(true)
    expect(graph.get('US-B2')!.has('US-DEP')).toBe(true)
  })
})

describe('topologicalSort', () => {
  test('sorts independent nodes alphabetically', () => {
    const entries = [
      makeEntry('US-C', 0, 'D'),
      makeEntry('US-A', 0, 'D'),
      makeEntry('US-B', 0, 'D'),
    ]
    const parsed: ParsedFeatures = { entries, dependencies: [] }
    const graph = buildDependencyGraph(parsed)

    const sorted = topologicalSort(graph, entries)
    expect(sorted).toEqual(['US-A', 'US-B', 'US-C'])
  })

  test('respects dependency order', () => {
    const entries = [makeEntry('US-B', 0, 'DomainB'), makeEntry('US-A', 0, 'DomainA')]
    const parsed: ParsedFeatures = {
      entries,
      dependencies: [makeDep('DomainB', ['US-A'])],
    }
    const graph = buildDependencyGraph(parsed)

    const sorted = topologicalSort(graph, entries)
    expect(sorted.indexOf('US-A')).toBeLessThan(sorted.indexOf('US-B'))
  })

  test('handles chain dependencies: A → B → C', () => {
    const entries = [
      makeEntry('US-C', 0, 'DC'),
      makeEntry('US-A', 0, 'DA'),
      makeEntry('US-B', 0, 'DB'),
    ]
    const parsed: ParsedFeatures = {
      entries,
      dependencies: [makeDep('DB', ['US-A']), makeDep('DC', ['US-B'])],
    }
    const graph = buildDependencyGraph(parsed)

    const sorted = topologicalSort(graph, entries)
    expect(sorted).toEqual(['US-A', 'US-B', 'US-C'])
  })

  test('throws DependencyCycleError on circular dependency', () => {
    const entries = [makeEntry('US-A', 0, 'DA'), makeEntry('US-B', 0, 'DB')]
    // A depends on B, B depends on A
    const graph = new Map<string, Set<string>>()
    graph.set('US-A', new Set(['US-B']))
    graph.set('US-B', new Set(['US-A']))

    expect(() => topologicalSort(graph, entries)).toThrow(DependencyCycleError)
  })

  test('reports the actual cycle, not every feature blocked behind it', () => {
    const entries = ['US-A', 'US-B', 'US-C', 'US-D'].map((id) => makeEntry(id, 0, 'D'))
    // A <-> B is the loop; C depends on A and D on C, so both are blocked.
    const graph = new Map<string, Set<string>>([
      ['US-A', new Set(['US-B'])],
      ['US-B', new Set(['US-A'])],
      ['US-C', new Set(['US-A'])],
      ['US-D', new Set(['US-C'])],
    ])
    const error = (() => {
      try {
        topologicalSort(graph, entries)
      } catch (caught) {
        return caught
      }
      return undefined
    })()
    expect(error).toBeInstanceOf(DependencyCycleError)
    expect((error as DependencyCycleError).cycle).toEqual(['US-A', 'US-B', 'US-A'])
    expect((error as DependencyCycleError).blocked).toBe(4)
  })
})

describe('findCycle', () => {
  test('starts from a blocked dependent and still returns only the loop', () => {
    const graph = new Map<string, Set<string>>([
      ['US-A', new Set(['US-X'])],
      ['US-X', new Set(['US-Y'])],
      ['US-Y', new Set(['US-X'])],
    ])
    expect(findCycle(graph, new Set(['US-A', 'US-X', 'US-Y']))).toEqual(['US-X', 'US-Y', 'US-X'])
  })
})

describe('assignPriorities', () => {
  test('assigns phase-based priority ranges', () => {
    const entries = [
      makeEntry('US-A', 0, 'D'),
      makeEntry('US-B', 1, 'D'),
      makeEntry('US-C', 2, 'D'),
      makeEntry('US-D', 3, 'D'),
    ]

    const priorities = assignPriorities(['US-A', 'US-B', 'US-C', 'US-D'], entries)

    expect(priorities.get('US-A')).toBe(0) // Phase 0: 0-999
    expect(priorities.get('US-B')).toBe(1000) // Phase 1: 1000-1999
    expect(priorities.get('US-C')).toBe(2000) // Phase 2: 2000-2999
    expect(priorities.get('US-D')).toBe(3000) // Phase 3: 3000-3999
  })

  test('increments within same phase', () => {
    const entries = [
      makeEntry('US-A', 0, 'D'),
      makeEntry('US-B', 0, 'D'),
      makeEntry('US-C', 0, 'D'),
    ]

    const priorities = assignPriorities(['US-A', 'US-B', 'US-C'], entries)

    expect(priorities.get('US-A')).toBe(0)
    expect(priorities.get('US-B')).toBe(1)
    expect(priorities.get('US-C')).toBe(2)
  })

  test('preserves topological order within phase', () => {
    const entries = [makeEntry('US-DEP', 0, 'D'), makeEntry('US-FEAT', 0, 'D')]

    // DEP comes before FEAT in topological order
    const priorities = assignPriorities(['US-DEP', 'US-FEAT'], entries)

    expect(priorities.get('US-DEP')!).toBeLessThan(priorities.get('US-FEAT')!)
  })
})

describe('computePriorities (full pipeline)', () => {
  test('assigns correct priorities for dependency chain across phases', () => {
    const parsed: ParsedFeatures = {
      entries: [
        makeEntry('US-BASE', 0, 'Base'),
        makeEntry('US-MID', 0, 'Mid'),
        makeEntry('US-TOP', 1, 'Top'),
      ],
      dependencies: [makeDep('Mid', ['US-BASE']), makeDep('Top', ['US-MID'])],
    }

    const priorities = computePriorities(parsed)

    // US-BASE has no deps → lowest priority number in Phase 0
    // US-MID depends on US-BASE → higher in Phase 0
    // US-TOP is Phase 1 → starts at 1000
    expect(priorities.get('US-BASE')!).toBeLessThan(priorities.get('US-MID')!)
    expect(priorities.get('US-MID')!).toBeLessThan(priorities.get('US-TOP')!)
    expect(priorities.get('US-TOP')!).toBeGreaterThanOrEqual(1000)
  })

  test('handles no dependencies (pure alphabetical within phase)', () => {
    const parsed: ParsedFeatures = {
      entries: [
        makeEntry('US-ZEBRA', 0, 'D'),
        makeEntry('US-ALPHA', 0, 'D'),
        makeEntry('US-MID', 0, 'D'),
      ],
      dependencies: [],
    }

    const priorities = computePriorities(parsed)

    // Alphabetical: ALPHA < MID < ZEBRA
    expect(priorities.get('US-ALPHA')!).toBeLessThan(priorities.get('US-MID')!)
    expect(priorities.get('US-MID')!).toBeLessThan(priorities.get('US-ZEBRA')!)
  })

  test('throws on circular dependencies', () => {
    const parsed: ParsedFeatures = {
      entries: [makeEntry('US-A', 0, 'DA'), makeEntry('US-B', 0, 'DB')],
      dependencies: [makeDep('DA', ['US-B']), makeDep('DB', ['US-A'])],
    }

    expect(() => computePriorities(parsed)).toThrow(DependencyCycleError)
  })
})
