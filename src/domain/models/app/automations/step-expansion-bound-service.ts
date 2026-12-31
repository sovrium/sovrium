/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { nodesOnCycles } from '@/domain/kernel/matching/cycle-detection'
import { inlineStepsOf, stepReferenceOf } from './reachable-steps-service'

/**
 * How many steps a run expands to, and the engine's bound on it.
 *
 * A run inlines each `$ref` step into the action of the template it names,
 * every time it is used: a template reached with different `$vars`, or on
 * several branches, is expanded once per use. A few levels of templates used
 * several times inside each other multiply what a run inlines at its start,
 * and what every decode-time rule walks. So a run expands at most
 * {@link MAX_EXPANDED_STEPS} steps: the config decode refuses a root that
 * expands to more, through its templates and the automations it calls, and a
 * run stops at the same bound with the same sentence.
 *
 * The bound is the engine's, not a key or an environment variable: one value
 * suits every host. Counting stops as soon as it is passed, so a config
 * expanding without end is read in time close to the bound. A template (or an
 * automation) already on the chain counts as one step and is not entered
 * again, as a run leaves a cycle unexpanded. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The most steps one run expands to, its templates inlined. */
export const MAX_EXPANDED_STEPS = 10_000

/** What a count reads: the templates by name, and the automations when calls are followed. */
export interface ExpansionIndex {
  readonly templates: ReadonlyMap<string, RawRecord>
  /** Absent: an `automation/call` counts as one step, as a run inlines it. */
  readonly automations?: ReadonlyMap<string, RawRecord>
}

/** The sentence a root expanding past the bound is refused with, at decode and at run. */
export const expansionBoundRefusal = (
  noun: 'Automation' | 'Action template',
  name: string
): string =>
  `${noun} '${name}' expands to more than ${String(MAX_EXPANDED_STEPS)} steps through its templates and calls. Reduce how many times a template is used inside another.`

/** The templates and automations a reference in `body` names, as count keys. */
const referencedKeys = (body: unknown, index: ExpansionIndex): readonly string[] =>
  inlineStepsOf(body).flatMap((step) => {
    const reference = stepReferenceOf(step)
    if (reference === undefined) return []
    if (reference.kind === 'template') {
      return index.templates.has(reference.name) ? [`template:${reference.name}`] : []
    }
    const { automations } = index
    if (automations === undefined) return []
    const names = reference.kind === 'automation' ? [reference.name] : [...automations.keys()]
    return names.filter((name) => automations.has(name)).map((name) => `automation:${name}`)
  })

/**
 * The templates and automations on a cycle of references. Any other one
 * cannot reach a template or automation that reaches it, so it expands the
 * same way from any caller and its count can be kept and read again.
 */
const cyclicKeysOf = (index: ExpansionIndex): ReadonlySet<string> =>
  nodesOnCycles(
    new Map([
      ...[...index.templates].map(
        ([name, template]) =>
          [`template:${name}`, referencedKeys(template['action'], index)] as const
      ),
      ...[...(index.automations ?? [])].map(
        ([name, automation]) =>
          [`automation:${name}`, referencedKeys(automation['actions'], index)] as const
      ),
    ])
  )

/** What a count reads, and the counts already known. */
interface Counting {
  readonly index: ExpansionIndex
  /** The templates and automations on a cycle, whose count depends on the chain. */
  readonly cyclic: ReadonlySet<string>
  /** The count of every template and automation off a cycle already read. */
  readonly known: Map<string, number>
}

/** One template or automation the count has entered and not yet left. */
interface Frame {
  /** `template:<name>` or `automation:<name>`; absent for steps of no template or automation. */
  readonly key: string | undefined
  readonly steps: readonly RawRecord[]
  next: number
  /** The steps counted so far, stopping one past the bound. */
  sum: number
  /** The automations the step just read calls, still to be entered. */
  calls: readonly string[]
  nextCall: number
}

const PAST_BOUND = MAX_EXPANDED_STEPS + 1

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- an explicit stack, local to one call: a recursive walk exhausts the call stack on a chain of thousands of templates, and re-reading a template at every use made a long chain quadratic */
/** The stack of one count, and the templates and automations on its chain. */
interface Walk {
  readonly counting: Counting
  readonly stack: Frame[]
  readonly onChain: Set<string>
  /** The count of the outermost frame, once it is left. */
  result: number
}

const push = (walk: Walk, key: string | undefined, body: unknown): void => {
  if (key !== undefined) walk.onChain.add(key)
  walk.stack.push({ key, steps: inlineStepsOf(body), next: 0, sum: 0, calls: [], nextCall: 0 })
}

const add = (frame: Frame, count: number): void => {
  frame.sum = Math.min(frame.sum + count, PAST_BOUND)
}

/**
 * Enter `key`, or read its known count. One already on the chain is not
 * entered again: a template stays the one step it is, a call adds nothing
 * more.
 */
const visit = (walk: Walk, frame: Frame, key: string, body: unknown): void => {
  if (walk.onChain.has(key)) {
    add(frame, key.startsWith('template:') ? 1 : 0)
    return
  }
  const count = walk.counting.known.get(key)
  if (count === undefined) push(walk, key, body)
  else add(frame, count)
}

/** Leave the top frame: its count is kept when off a cycle, and added to its caller's. */
const leave = (walk: Walk, frame: Frame): void => {
  walk.stack.pop()
  if (frame.key !== undefined) {
    walk.onChain.delete(frame.key)
    if (!walk.counting.cyclic.has(frame.key)) walk.counting.known.set(frame.key, frame.sum)
  }
  const caller = walk.stack[walk.stack.length - 1]
  if (caller === undefined) walk.result = frame.sum
  else add(caller, frame.sum)
}

/** Read the frame's next step: a template entered, a step counted, the automations it calls noted. */
const readStep = (walk: Walk, frame: Frame): void => {
  const step = frame.steps[frame.next]!
  frame.next += 1
  const reference = stepReferenceOf(step)
  const { index } = walk.counting
  if (reference?.kind === 'template') {
    const template = index.templates.get(reference.name)
    // A missing template, or one already on the chain, stays the one step it is.
    if (template === undefined) add(frame, 1)
    else visit(walk, frame, `template:${reference.name}`, template['action'])
    return
  }
  // A `path` branch is read as a record too; only an action (it has a `type`) is a step.
  if (typeof step['type'] === 'string') add(frame, 1)
  const { automations } = index
  if (reference === undefined || automations === undefined) return
  frame.calls = reference.kind === 'automation' ? [reference.name] : [...automations.keys()]
  frame.nextCall = 0
}

/** Enter the next automation the frame's current step calls. */
const readCall = (walk: Walk, frame: Frame): void => {
  const name = frame.calls[frame.nextCall]!
  frame.nextCall += 1
  const automation = walk.counting.index.automations?.get(name)
  if (automation !== undefined) visit(walk, frame, `automation:${name}`, automation['actions'])
}

/**
 * The count of `steps`, read with an explicit stack. Each template or
 * automation off a cycle is counted once, kept in `known`, and read again at
 * its next use; a count stops one past the bound, so a template on a cycle
 * is read at most until then.
 */
const countSteps = (steps: unknown, self: string | undefined, counting: Counting): number => {
  const already = self === undefined ? undefined : counting.known.get(self)
  if (already !== undefined) return already
  const walk: Walk = { counting, stack: [], onChain: new Set(), result: 0 }
  push(walk, self, steps)
  while (walk.stack.length > 0) {
    const frame = walk.stack[walk.stack.length - 1]!
    const callsLeft = frame.nextCall < frame.calls.length
    if (frame.sum > MAX_EXPANDED_STEPS || (!callsLeft && frame.next >= frame.steps.length)) {
      leave(walk, frame)
    } else if (callsLeft) readCall(walk, frame)
    else readStep(walk, frame)
  }
  return walk.result
}
/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the count ends here */

const countingOf = (index: ExpansionIndex): Counting => ({
  index,
  cyclic: cyclicKeysOf(index),
  known: new Map(),
})

/**
 * How many steps `steps` expand to, its templates inlined at each use (and the
 * automations it calls, when `index` names them), the count stopping one past
 * {@link MAX_EXPANDED_STEPS}. `self` is the template or automation `steps`
 * belong to (`template:<name>`, `automation:<name>`), already on the chain.
 */
export const expandedStepCount = (steps: unknown, index: ExpansionIndex, self?: string): number =>
  countSteps(steps, self, countingOf(index))

const listOf = (config: RawRecord, key: 'actions' | 'automations'): readonly RawRecord[] => {
  const list = config[key]
  return Array.isArray(list) ? list.filter(isRecord) : []
}

const name = (entry: RawRecord): string => String(entry['name'] ?? '(unnamed)')

/** The first entry of each name, as the runtime finds one. */
const byName = (entries: readonly RawRecord[]): ReadonlyMap<string, RawRecord> =>
  new Map(entries.toReversed().map((entry) => [String(entry['name']), entry] as const))

/**
 * One refusal per automation or action template of `config` expanding to more
 * than {@link MAX_EXPANDED_STEPS} steps, through its templates and the
 * automations it calls.
 */
export const expansionBoundRefusals = (config: unknown): readonly string[] => {
  if (!isRecord(config)) return []
  const automations = listOf(config, 'automations')
  const templates = listOf(config, 'actions')
  const index: ExpansionIndex = { templates: byName(templates), automations: byName(automations) }
  // One reading for every root: a template counted under one is read again under the next.
  const counting = countingOf(index)
  const over = (body: unknown, self: string): boolean =>
    countSteps(body, self, counting) > MAX_EXPANDED_STEPS
  return [
    ...automations
      .filter((automation) => over(automation['actions'], `automation:${name(automation)}`))
      .map((automation) => expansionBoundRefusal('Automation', name(automation))),
    ...templates
      .filter((template) => over(template['action'], `template:${name(template)}`))
      .map((template) => expansionBoundRefusal('Action template', name(template))),
  ]
}
