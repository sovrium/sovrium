/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared cycle detection utilities using depth-first search (DFS)
 * Used for detecting circular dependencies in both formula fields and table relationships
 */

/**
 * Detect cycles in a dependency graph using depth-first search (DFS)
 *
 * @param dependencyGraph - Map of node name to array of nodes it depends on
 * @returns Array of node names involved in circular dependencies, or empty array if none found
 *
 * @example
 * ```typescript
 * const graph = new Map([
 *   ['A', ['B']],
 *   ['B', ['C']],
 *   ['C', ['A']], // Circular: A -> B -> C -> A
 * ])
 * detectCycles(graph) // ['A', 'B', 'C']
 * ```
 */
/** One node the walk has entered and not yet left, with the next dependency it reads. */
interface Frame {
  readonly node: string
  readonly dependencies: ReadonlyArray<string>
  next: number
}

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- an explicit stack, local to one call: a recursive walk exhausts the call stack on a chain of tens of thousands of nodes, and a fold would copy the path at every step */
export const detectCycles = (
  dependencyGraph: ReadonlyMap<string, ReadonlyArray<string>>
): ReadonlyArray<string> => {
  // Each node is entered once and each edge read once, so the work grows with
  // the graph, never with its paths. The order is the recursive walk's: when a
  // circle is met, `circle` holds the repeated node first, then each node of
  // the path back to the walk's start.
  const visited = new Set<string>()
  const onPath = new Set<string>()
  const circle = new Set<string>()
  const path: Frame[] = []

  const enter = (node: string): void => {
    visited.add(node)
    onPath.add(node)
    path.push({ node, dependencies: dependencyGraph.get(node) ?? [], next: 0 })
  }

  /** Whether a circle is met from `start`, a node not yet visited. */
  const walkFrom = (start: string): boolean => {
    enter(start)
    while (path.length > 0) {
      const frame = path[path.length - 1]!
      if (frame.next >= frame.dependencies.length) {
        onPath.delete(frame.node)
        path.pop()
        continue
      }
      const dependency = frame.dependencies[frame.next]!
      frame.next += 1
      if (!dependencyGraph.has(dependency)) continue
      if (onPath.has(dependency)) {
        circle.add(dependency)
        // The repeated node is the one node of the path the circle already names
        for (let index = path.length - 1; index >= 0; index -= 1) circle.add(path[index]!.node)
        return true
      }
      if (!visited.has(dependency)) enter(dependency)
    }
    return false
  }

  for (const node of dependencyGraph.keys()) {
    if (!visited.has(node) && walkFrom(node)) return [...circle]
  }
  return []
}

/**
 * Depth first from each of `starts` not yet in `seen`: every node reached, in
 * the order each is finished. `seen` is marked as the walk goes.
 */
const finishOrder = (
  starts: Iterable<string>,
  graph: ReadonlyMap<string, ReadonlyArray<string>>,
  seen: Set<string>
): string[] => {
  const order: string[] = []
  for (const start of starts) {
    if (seen.has(start)) continue
    seen.add(start)
    const stack: Frame[] = [{ node: start, dependencies: graph.get(start) ?? [], next: 0 }]
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!
      if (frame.next >= frame.dependencies.length) {
        stack.pop()
        order.push(frame.node)
        continue
      }
      const target = frame.dependencies[frame.next]!
      frame.next += 1
      if (seen.has(target)) continue
      seen.add(target)
      stack.push({ node: target, dependencies: graph.get(target) ?? [], next: 0 })
    }
  }
  return order
}

/**
 * The groups of nodes that reach each other (strongly connected components),
 * every node of the graph in exactly one group, a node on no cycle alone in
 * its own. Two passes, each entering every node once and reading every edge
 * once, with explicit stacks: linear in the graph, whatever its depth. A
 * dependency that is not a key of `dependencyGraph` is a node with none.
 *
 * @example
 * ```typescript
 * stronglyConnectedComponents(new Map([['A', ['B']], ['B', ['A']], ['C', ['A']]]))
 * // [['C'], ['A', 'B']] (some order)
 * ```
 */
export const stronglyConnectedComponents = (
  dependencyGraph: ReadonlyMap<string, ReadonlyArray<string>>
): ReadonlyArray<ReadonlyArray<string>> => {
  const order = finishOrder(dependencyGraph.keys(), dependencyGraph, new Set())
  const reversed = new Map<string, string[]>()
  for (const [from, dependencies] of dependencyGraph) {
    for (const to of dependencies) {
      const sources = reversed.get(to)
      if (sources === undefined) reversed.set(to, [from])
      else sources.push(from)
    }
  }
  const seen = new Set<string>()
  const groups: string[][] = []
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const group = finishOrder([order[index]!], reversed, seen)
    if (group.length > 0) groups.push(group)
  }
  return groups
}

/** The nodes that lie on a cycle: in a group of two or more, or depending on themselves. */
export const nodesOnCycles = (
  dependencyGraph: ReadonlyMap<string, ReadonlyArray<string>>
): ReadonlySet<string> =>
  new Set(
    stronglyConnectedComponents(dependencyGraph).flatMap((group) =>
      group.length > 1 || (dependencyGraph.get(group[0]!) ?? []).includes(group[0]!) ? group : []
    )
  )
