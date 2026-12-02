/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { HashMap, Option } from 'effect'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { inlineStepsOf, stepReferenceOf } from './reachable-steps-service'

/**
 * Whether an action template or an automation reaches an `instance` step.
 *
 * An `instance` action acts on, or reads, the other apps of a supervising
 * host, so no AI road may reach one: an action template or a manual
 * automation offered with `aiAccess` must not hold one at any depth. The
 * config decode refuses such an offer (`ai-instance-road-validation.ts`), and the
 * MCP server withholds it from its tools with this same reading, so the two
 * can never disagree.
 *
 * "Reaches" walks the tree: the template's `action` or the automation's
 * `actions`, `path` branches (`props.paths[].actions`), `loop` bodies
 * (`props.actions`), a `$ref` to another template (by name in `app.actions`)
 * and an `automation/call` step (by `props.name` in `app.automations`; a name
 * holding a template may be any automation), transitively: the references
 * `reachable-steps-service` reads, the one reading of what a step runs.
 *
 * The answer for every template and automation is computed at once, in one
 * pass over the reference graph read backwards from the entities that hold an
 * instance step themselves: linear in the size of the config, whatever the
 * cycles. Walking each offered entity on its own made a config of a thousand
 * chained templates take seconds to decode.
 */

/** Which kind of entity a walk starts from, or passed through. */
export type AiOfferKind = 'template' | 'automation'

/** A named template or automation. */
export interface AiOfferEntity {
  readonly kind: AiOfferKind
  readonly name: string
}

/** The first instance step a walk found, and the entity declaring it when that is not the root. */
export interface InstanceReach {
  readonly step: string
  readonly operator: string
  readonly through?: AiOfferEntity
}

type Raw = Readonly<Record<string, unknown>>

/** An instance step and the template or automation whose own tree declares it. */
interface Found {
  readonly step: string
  readonly operator: string
  readonly owner: AiOfferEntity
}

/** One template or automation: its own first instance step, and whom it hands control to. */
interface Node {
  readonly entity: AiOfferEntity
  readonly key: string
  readonly direct?: Found
  readonly refs: readonly string[]
}

const keyOf = (entity: AiOfferEntity): string => `${entity.kind}:${entity.name}`

const entriesOf = (app: Raw, key: 'actions' | 'automations'): readonly Raw[] => {
  const list = app[key]
  return Array.isArray(list) ? list.filter(isRecord) : []
}

/** The keys of the entities a step hands control to (`reachable-steps-service`'s reading). */
const referencedKeys = (step: Raw, automations: readonly string[]): readonly string[] => {
  const reference = stepReferenceOf(step)
  if (reference === undefined) return []
  if (reference.kind === 'every-automation') {
    return automations.map((name) => keyOf({ kind: 'automation', name }))
  }
  return [keyOf(reference)]
}

const nodeOf = (entity: AiOfferEntity, body: unknown, automations: readonly string[]): Node => {
  const steps = inlineStepsOf(body)
  const instance = steps.find((step) => step['type'] === 'instance')
  const refs = steps.flatMap((step) => referencedKeys(step, automations))
  const direct: Found | undefined =
    instance === undefined
      ? undefined
      : {
          step: typeof instance['name'] === 'string' ? instance['name'] : '(unnamed)',
          operator: String(instance['operator'] ?? ''),
          owner: entity,
        }
  return { entity, key: keyOf(entity), refs, ...(direct === undefined ? {} : { direct }) }
}

/** Every template and automation of the app, the first one of a name kept, as the runtime does. */
const nodesOf = (app: Raw): ReadonlyMap<string, Node> => {
  const names = [...new Set(entriesOf(app, 'automations').map((entry) => String(entry['name'])))]
  const templates = entriesOf(app, 'actions').map((entry) =>
    nodeOf({ kind: 'template', name: String(entry['name']) }, entry['action'], names)
  )
  const automations = entriesOf(app, 'automations').map((entry) =>
    nodeOf({ kind: 'automation', name: String(entry['name']) }, entry['actions'], names)
  )
  return new Map([...templates, ...automations].toReversed().map((node) => [node.key, node]))
}

/** For each entity, the entities that hand control to it. */
const parentsOf = (nodes: ReadonlyMap<string, Node>): ReadonlyMap<string, readonly string[]> => {
  const edges = [...nodes.values()].flatMap((node) =>
    [...new Set(node.refs)].map((child) => ({ child, parent: node.key }))
  )
  const grouped = Map.groupBy(edges, (edge) => edge.child)
  return new Map([...grouped].map(([child, list]) => [child, list.map((edge) => edge.parent)]))
}

/** The reach a newly reached entity takes: that of its first reference already reached. */
const reachThroughRefs = (node: Node, reached: HashMap.HashMap<string, Found>): Found | undefined =>
  node.refs
    .map((ref) => Option.getOrUndefined(HashMap.get(reached, ref)))
    .find((found) => found !== undefined)

/** Breadth-first, backwards along the references, one level per call. */
const spread = (
  frontier: readonly string[],
  reached: HashMap.HashMap<string, Found>,
  nodes: ReadonlyMap<string, Node>,
  parents: ReadonlyMap<string, readonly string[]>
): HashMap.HashMap<string, Found> => {
  if (frontier.length === 0) return reached
  const fresh = [...new Set(frontier.flatMap((key) => parents.get(key) ?? []))].filter(
    (key) => !HashMap.has(reached, key)
  )
  const next = fresh.reduce((map, key) => {
    const node = nodes.get(key)
    const found = node === undefined ? undefined : reachThroughRefs(node, reached)
    return found === undefined ? map : HashMap.set(map, key, found)
  }, reached)
  return spread(fresh, next, nodes, parents)
}

/**
 * The reading for every template and automation of `app` at once: a lookup
 * answering the first `instance` step an entity reaches, or `undefined`.
 * Compute it once when asking about many entities.
 */
export const instanceReachIndex = (
  app: unknown
): ((root: AiOfferEntity) => InstanceReach | undefined) => {
  if (!isRecord(app)) return () => undefined
  const nodes = nodesOf(app)
  const holders = [...nodes.values()].flatMap((node) =>
    node.direct === undefined ? [] : [[node.key, node.direct] as const]
  )
  const reached = spread(
    holders.map(([key]) => key),
    HashMap.fromIterable(holders),
    nodes,
    parentsOf(nodes)
  )
  return (root) => {
    const found = Option.getOrUndefined(HashMap.get(reached, keyOf(root)))
    if (found === undefined) return undefined
    const { owner, ...reach } = found
    const sameAsRoot = owner.kind === root.kind && owner.name === root.name
    return sameAsRoot ? reach : { ...reach, through: owner }
  }
}

/**
 * The first `instance` step `root` reaches in `app`, or `undefined` when it
 * reaches none. `through` names the template or automation declaring the
 * step when it is not `root` itself.
 */
export const instanceStepReachedBy = (
  app: unknown,
  root: AiOfferEntity
): InstanceReach | undefined => instanceReachIndex(app)(root)
