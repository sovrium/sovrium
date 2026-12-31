/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Feature Dependency Graph
 *
 * Builds a directed acyclic graph (DAG) from FEATURES.md dependency declarations,
 * performs topological sort using Kahn's algorithm, and assigns priority numbers.
 *
 * Priority scheme:
 * - Phase 0: 0-999
 * - Phase 1: 1000-1999
 * - Phase 2: 2000-2999
 * - Phase 3: 3000-3999
 *
 * Within each phase, priority is determined by:
 * 1. Dependency order (topological sort — dependees before dependants)
 * 2. Alphabetical tiebreaking (by US-ID) for features with no dependency relationship
 */

import type { FeatureEntry, ParsedFeatures } from './features-parser'

/**
 * Error thrown when the dependency graph contains a cycle.
 */
export class DependencyCycleError extends Error {
  /** One actual cycle, each id depending on the next, first id repeated last. */
  readonly cycle: readonly string[]
  /** How many features could not be ordered: the cycle plus its dependents. */
  readonly blocked: number

  constructor(cycle: readonly string[], blocked: number = cycle.length) {
    super(
      `Dependency cycle detected (each depends on the next): ${cycle.join(' → ')}` +
        (blocked > cycle.length ? ` — ${blocked} feature(s) blocked behind it` : '')
    )
    this.name = 'DependencyCycleError'
    this.cycle = cycle
    this.blocked = blocked
  }
}

/**
 * Adjacency list representation of the dependency graph.
 * Key: US-ID, Value: Set of US-IDs that this feature depends on.
 */
type AdjacencyList = Map<string, Set<string>>

/**
 * Build a dependency graph from parsed FEATURES.md data.
 *
 * Dependencies are resolved in two ways:
 * 1. Explicit: `<!-- priority:depends_on US-FOO, US-BAR -->` comments link all features
 *    in that domain section to the specified US-IDs
 * 2. Phase ordering: Phase N features implicitly depend on Phase N-1 features
 *    (this is handled at priority assignment time, not in the graph)
 *
 * @param parsed Parsed FEATURES.md data
 * @returns Adjacency list where edges point from dependent → dependency
 */
export function buildDependencyGraph(parsed: ParsedFeatures): AdjacencyList {
  const graph: AdjacencyList = new Map()
  const allUsIds = new Set(parsed.entries.map((e) => e.usId))

  // Initialize all nodes
  for (const usId of allUsIds) {
    graph.set(usId, new Set())
  }

  // Build domain → US-IDs mapping for resolving domain-level dependencies
  const domainToUsIds = new Map<string, string[]>()
  for (const entry of parsed.entries) {
    const existing = domainToUsIds.get(entry.domain)
    if (existing) {
      existing.push(entry.usId)
    } else {
      domainToUsIds.set(entry.domain, [entry.usId])
    }
  }

  // Add edges from dependency declarations
  for (const dep of parsed.dependencies) {
    const domainUsIds = domainToUsIds.get(dep.domain) ?? []

    for (const depUsId of dep.dependsOn) {
      // Only add edge if the dependency target exists in FEATURES.md
      if (!allUsIds.has(depUsId)) continue

      // Every feature in this domain depends on the declared dependency
      for (const usId of domainUsIds) {
        // No self-dependencies
        if (usId === depUsId) continue

        const deps = graph.get(usId)
        if (deps) {
          deps.add(depUsId)
        }
      }
    }
  }

  return graph
}

/**
 * One actual cycle among the nodes Kahn's algorithm could not emit.
 *
 * The unsorted set is NOT the cycle: it is the cycle plus everything that
 * depends on it, transitively. Reporting that set named 42 AI stories when
 * the defect was a two-node loop. Every unsorted node keeps at least one
 * dependency inside the set (otherwise its in-degree would have reached zero),
 * so following any such dependency from any start must revisit a node; the
 * path from that node's first visit is a cycle. Sorted starts and dependency
 * order keep the report deterministic. Pure.
 */
export const findCycle = (graph: AdjacencyList, unsorted: ReadonlySet<string>): string[] => {
  const start = [...unsorted].sort()[0]
  if (start === undefined) return []
  const path: string[] = []
  const position = new Map<string, number>()
  let node: string | undefined = start
  while (node !== undefined && !position.has(node)) {
    position.set(node, path.length)
    path.push(node)
    node = [...(graph.get(node) ?? [])].filter((dep) => unsorted.has(dep)).sort()[0]
  }
  if (node === undefined) return path
  return [...path.slice(position.get(node)), node]
}

/**
 * Perform topological sort on the dependency graph using Kahn's algorithm.
 *
 * Features with no remaining dependencies are emitted first (highest priority).
 * Among features with equal in-degree, alphabetical order by US-ID is used as tiebreaker.
 *
 * @param graph Adjacency list (dependent → dependencies)
 * @param entries Feature entries for metadata
 * @returns Topologically sorted US-IDs
 * @throws DependencyCycleError if the graph contains a cycle
 */
export function topologicalSort(graph: AdjacencyList, _entries: readonly FeatureEntry[]): string[] {
  // Calculate in-degree for each node (how many features depend on it being done first)
  // In our graph, edges point from dependent → dependency
  // So we need to reverse: in-degree = how many nodes point TO this node as a dependency
  const inDegree = new Map<string, number>()
  const reverseGraph = new Map<string, Set<string>>() // dependency → dependents

  for (const [node] of graph) {
    inDegree.set(node, 0)
    reverseGraph.set(node, new Set())
  }

  for (const [dependent, dependencies] of graph) {
    for (const dep of dependencies) {
      // dep must be processed before dependent
      // So dependent has an incoming edge from dep
      inDegree.set(dependent, (inDegree.get(dependent) ?? 0) + 1)
      const rev = reverseGraph.get(dep)
      if (rev) {
        rev.add(dependent)
      }
    }
  }

  // Initialize queue with nodes that have no dependencies (in-degree = 0)
  // Sort alphabetically for deterministic output
  const queue: string[] = []
  for (const [node, degree] of inDegree) {
    if (degree === 0) {
      queue.push(node)
    }
  }
  queue.sort()

  const sorted: string[] = []

  while (queue.length > 0) {
    // Sort queue alphabetically for deterministic tiebreaking
    queue.sort()

    const node = queue.shift()!
    sorted.push(node)

    // Reduce in-degree for all dependents
    const dependents = reverseGraph.get(node) ?? new Set()
    for (const dependent of dependents) {
      const newDegree = (inDegree.get(dependent) ?? 1) - 1
      inDegree.set(dependent, newDegree)
      if (newDegree === 0) {
        queue.push(dependent)
      }
    }
  }

  // If we didn't visit all nodes, there's a cycle
  if (sorted.length !== graph.size) {
    const remaining = [...graph.keys()].filter((n) => !sorted.includes(n))
    throw new DependencyCycleError(findCycle(graph, new Set(remaining)), remaining.length)
  }

  return sorted
}

/**
 * Assign priority numbers to features based on phase and topological order.
 *
 * Priority scheme:
 * - Phase 0: 0, 1, 2, ... (up to 999)
 * - Phase 1: 1000, 1001, 1002, ...
 * - Phase 2: 2000, 2001, 2002, ...
 * - Phase 3: 3000, 3001, 3002, ...
 *
 * Within each phase, features are ordered by their position in the topological sort.
 * Features in earlier phases always have lower priority numbers than features in later phases.
 *
 * @param sortedUsIds Topologically sorted US-IDs
 * @param entries Feature entries for phase information
 * @returns Map of US-ID → priority number
 */
export function assignPriorities(
  sortedUsIds: readonly string[],
  entries: readonly FeatureEntry[]
): Map<string, number> {
  const entryMap = new Map(entries.map((e) => [e.usId, e]))
  const priorities = new Map<string, number>()

  // Group sorted IDs by phase, preserving topological order within each phase
  const phaseGroups = new Map<number, string[]>()
  for (const usId of sortedUsIds) {
    const entry = entryMap.get(usId)
    const phase = entry?.phase ?? 0
    const group = phaseGroups.get(phase)
    if (group) {
      group.push(usId)
    } else {
      phaseGroups.set(phase, [usId])
    }
  }

  // Assign priorities per phase
  const phases = [...phaseGroups.keys()].sort((a, b) => a - b)
  for (const phase of phases) {
    const group = phaseGroups.get(phase) ?? []
    const base = phase * 1000

    for (let i = 0; i < group.length; i++) {
      const usId = group[i]!
      priorities.set(usId, base + i)
    }
  }

  return priorities
}

/**
 * Full pipeline: parse → build graph → sort → assign priorities.
 *
 * @param parsed Parsed FEATURES.md data
 * @returns Map of US-ID → priority number
 * @throws DependencyCycleError if circular dependencies exist
 */
export function computePriorities(parsed: ParsedFeatures): Map<string, number> {
  const graph = buildDependencyGraph(parsed)
  const sorted = topologicalSort(graph, parsed.entries)
  return assignPriorities(sorted, parsed.entries)
}
