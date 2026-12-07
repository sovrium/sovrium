/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { HashMap, Option } from 'effect'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { stronglyConnectedComponents } from '@/domain/kernel/matching/cycle-detection'
import { inlineStepsOf, stepReferenceOf } from './reachable-steps-service'

/**
 * Action templates that reach themselves through `$ref`s.
 *
 * A chain of `$ref`s returning to a template it left ends, at decode and at
 * run: the repeated step is left as it is and fails when it runs. It never
 * does what its author meant, so it is warned about now, naming the templates
 * of the cycle, and refused from {@link CYCLE_REFUSED_IN}. A cycle in a branch
 * never taken runs today, which is why it is not refused at once.
 *
 * Each group of templates reaching each other is named once, from its first
 * template in declaration order, along the shortest way back to it; the
 * groups are found in one pass over the references, linear in the config.
 * Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The release that refuses a template cycle. */
export const CYCLE_REFUSED_IN = '0.50.0'

const nameOf = (entry: RawRecord): string => String(entry['name'] ?? '(unnamed)')

/** Each template's name, with the templates its action's `$ref` steps name, at any depth. */
const referencesOf = (config: RawRecord): ReadonlyMap<string, readonly string[]> => {
  const list = Array.isArray(config['actions']) ? config['actions'].filter(isRecord) : []
  const known = new Set(list.map(nameOf))
  // The first template of each name, as the runtime finds one, in declaration order.
  const firsts = [...Map.groupBy(list, nameOf).values()].flatMap((group) => group.slice(0, 1))
  return new Map(
    firsts.map((template) => {
      const refs = inlineStepsOf(template['action']).flatMap((step) => {
        const reference = stepReferenceOf(step)
        return reference?.kind === 'template' && known.has(reference.name) ? [reference.name] : []
      })
      return [nameOf(template), [...new Set(refs)]] as const
    })
  )
}

type Graph = ReadonlyMap<string, readonly string[]>

/** The way from `start` back to it inside `group`, breadth first, as the names along it. */
const cycleThrough = (
  start: string,
  group: ReadonlySet<string>,
  graph: Graph
): readonly string[] => {
  const step = (
    frontier: readonly string[],
    parents: HashMap.HashMap<string, string>
  ): readonly string[] => {
    const closing = frontier.find((node) => (graph.get(node) ?? []).includes(start))
    if (closing !== undefined || frontier.length === 0) {
      const pathTo = (node: string): readonly string[] => {
        const parent = Option.getOrUndefined(HashMap.get(parents, node))
        return parent === undefined ? [node] : [...pathTo(parent), node]
      }
      return closing === undefined ? [start] : [...pathTo(closing), start]
    }
    const next = frontier.flatMap((node) =>
      (graph.get(node) ?? [])
        .filter((target) => group.has(target) && target !== start && !HashMap.has(parents, target))
        .map((target) => [target, node] as const)
    )
    const fresh = [...new Map(next)]
    return step(
      fresh.map(([target]) => target),
      fresh.reduce((map, [target, from]) => HashMap.set(map, target, from), parents)
    )
  }
  return step([start], HashMap.empty())
}

/**
 * One warning per cycle of action templates in a RAW config, read before it is
 * decoded: `sovrium validate` and `sovrium start` print it, and the app still
 * starts.
 */
export const collectTemplateCycleWarnings = (
  config: unknown
): ReadonlyArray<{ readonly message: string }> => {
  if (!isRecord(config)) return []
  const references = referencesOf(config)
  const declared = [...references.keys()]
  const position = new Map(declared.map((name, at) => [name, at] as const))
  const cycles = stronglyConnectedComponents(references)
    .filter(
      (group) => group.length > 1 || (references.get(group[0] ?? '') ?? []).includes(group[0] ?? '')
    )
    .map((group) => {
      const members = new Set(group)
      const first = group.reduce((earliest, name) =>
        (position.get(name) ?? 0) < (position.get(earliest) ?? 0) ? name : earliest
      )
      return { first, cycle: cycleThrough(first, members, references) }
    })
    .toSorted((a, b) => (position.get(a.first) ?? 0) - (position.get(b.first) ?? 0))
    .map((entry) => entry.cycle)
  return cycles.map((cycle) => ({
    message: `Action templates ${cycle.map((name) => `'${name}'`).join(' -> ')} reach each other through $ref: the repeated step fails when it runs. Remove one of these $ref steps; from ${CYCLE_REFUSED_IN} the app is refused.`,
  }))
}
