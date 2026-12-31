/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One pruning walk over a component tree: what a rule refuses is dropped WITH
 * everything it holds, wherever a component keeps others
 * (`component-places-service.ts`).
 *
 * The page renderer drops with it what a reader is not shown, and a press of a
 * page's button is judged on the tree it leaves, so a button is pressable
 * exactly where the page draws it.
 */

import {
  placesBesideChildrenOf,
  referencedTemplateName,
  rewritePlaces,
} from './component-places-service'
import { COMPONENT_LENGTH_RULES } from './components/component-types/component-xor-rules'

/**
 * How one pruning pass decides: which nodes stay, and — for a surviving node —
 * any reshaping of its own fields before its descendants are walked.
 */
export interface PruneRule {
  readonly keep: (node: unknown) => boolean
  readonly reshape?: (node: object) => object
  /** Whether to walk into what a surviving node holds; every one is, when absent. */
  readonly enters?: (node: object) => boolean
}

/**
 * The label lists that name a node's `children` by position (`tabs.panels`,
 * `stepper.steps`, read from the rule that holds them to one length), each
 * without the labels of the children `isKept` refuses. A dropped body must take
 * its label with it, or every later body slides under the wrong one and the
 * label of a withheld body still reaches the page. Pass the labels as
 * substituted. A list of another length is not aligned, and is left out.
 */
export function labelsFollowingChildren<T>(
  node: object,
  children: readonly T[],
  isKept: (child: T) => boolean
): Readonly<Record<string, unknown>> {
  const fields = node as Readonly<Record<string, unknown>>
  return Object.fromEntries(
    COMPONENT_LENGTH_RULES.filter(
      (rule) => rule.type === fields['type'] && rule.keys[1] === 'children'
    ).flatMap((rule) => {
      const labels = fields[rule.keys[0]]
      return Array.isArray(labels) && labels.length === children.length
        ? [[rule.keys[0], labels.filter((_, index) => isKept(children[index] as T))]]
        : []
    })
  )
}

/** Keep what `rule` admits from one list, then walk into whatever survives. */
export function pruneNodes(nodes: readonly unknown[], rule: PruneRule): readonly unknown[] {
  return nodes.filter(rule.keep).map((node) => pruneNode(node, rule))
}

/**
 * Walk a SURVIVING node: reshape it, then prune its `children` and every other
 * place it keeps components in, a place holding one component coming back
 * `undefined` once dropped. The card of a gallery is walked too: the island
 * serialises it for every reader, so a gate there is judged here
 * (`visibility.record` excepted, which no pass here reads). A component
 * REFERENCE (inlined before these passes, so one still here has no subtree) and
 * a string child are returned as they are, and so is a node nothing changed.
 * Every place is walked because every one is DRAWN: a gated node a walk skipped
 * would be served to every reader.
 */
function pruneNode(node: unknown, rule: PruneRule): unknown {
  if (typeof node !== 'object' || node === null) return node
  if (referencedTemplateName(node as Readonly<Record<string, unknown>>) !== undefined) return node
  const reshaped = rule.reshape === undefined ? node : rule.reshape(node)
  if (rule.enters?.(reshaped) === false) return reshaped
  const pruned = pruneChildren(reshaped, rule)
  return rewritePlaces(
    pruned,
    placesBesideChildrenOf(pruned as Readonly<Record<string, unknown>>),
    (entries) => pruneNodes(entries, rule)
  )
}

/**
 * Prune a node's `children`, keeping a `tabs` strip or a `stepper` rail aligned
 * with its bodies.
 *
 * `tabs.panels[i]` names the tab that shows `children[i]`, as `stepper.steps[i]`
 * names a step: the alignment is positional, and decode refuses the two at
 * different lengths. Dropping a gated body without dropping its label would
 * slide every later body under the wrong one and leave the last empty. So when
 * the two are aligned, a dropped child takes its label with it: a reader the
 * body is withheld from is not shown a label for it either.
 */
function pruneChildren(node: object, rule: PruneRule): object {
  const { children } = node as { readonly children?: readonly unknown[] }
  if (!Array.isArray(children) || children.length === 0) return node
  const pruned = pruneNodes(children, rule)
  const unchanged =
    pruned.length === children.length && pruned.every((child, index) => child === children[index])
  if (unchanged) return node
  return {
    ...node,
    children: pruned,
    ...labelsFollowingChildren(node, children as readonly unknown[], rule.keep),
  }
}
