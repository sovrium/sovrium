/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Chunk, HashSet } from 'effect'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * The steps an automation, or an action template, can run: the one reading
 * every rule judging a step by who starts the run reads.
 *
 *   - inline, at any depth: the steps themselves, the steps of a `path`
 *     branch (`props.paths[].actions`) and of a `loop` body (`props.actions`);
 *   - each `$ref` step: the action of the template it names in `app.actions`,
 *     its `variables` overridden by the step's `$vars` and substituted as a
 *     run substitutes them ({@link substituteVarsInString}), followed again
 *     when that action is itself a `$ref` (it inherits the variables);
 *   - each `automation/call` step: the steps of the automation its
 *     `props.name` names; a name holding a template (`{{`) may be any
 *     automation, so it reaches every one.
 *
 * A name the app does not declare is skipped. Each automation is entered once
 * per walk, and each template once per set of variables, never twice on one
 * chain: a cycle of references ends. Every step comes with the templates and
 * automations the walk went through to reach it, outermost first.
 *
 * Runs over the config as written or as decoded (a `$ref` step is read by its
 * `$ref` key either way). Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** A template or an automation, as a walk enters it. */
export interface StepOwner {
  readonly kind: 'template' | 'automation'
  readonly name: string
}

/** One step a walk reached, and what it went through: empty for the root's own steps. */
export interface ReachedStep {
  readonly step: RawRecord
  readonly through: readonly StepOwner[]
}

/** What a step hands control to, when it hands it to anything. */
export type StepReference =
  | { readonly kind: 'template'; readonly name: string }
  | { readonly kind: 'automation'; readonly name: string }
  | { readonly kind: 'every-automation' }

/**
 * Substitute `$name` placeholders in `input` with `vars`, as a run does.
 * Unknown names pass through unchanged (so a literal `$5` survives); a known
 * name whose value is null or undefined resolves to ''.
 */
export const substituteVarsInString = (
  input: string,
  vars: Readonly<Record<string, unknown>>
): string =>
  input.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) return match
    const replacement = vars[name]
    return replacement === undefined || replacement === null ? '' : String(replacement)
  })

/** {@link substituteVarsInString} over every string a value holds, keys untouched. */
export const substituteVars = (
  value: unknown,
  vars: Readonly<Record<string, unknown>>
): unknown => {
  if (typeof value === 'string') return substituteVarsInString(value, vars)
  if (Array.isArray(value)) return value.map((item) => substituteVars(item, vars))
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, substituteVars(child, vars)])
  )
}

/** The values under a step that hold more steps: path branches and loop bodies. */
const nestedStepListsOf = (step: RawRecord): readonly unknown[] => {
  const props = isRecord(step['props']) ? step['props'] : {}
  return [step['actions'], step['paths'], props['actions'], props['paths']]
}

/** Every step of one tree, in reading order, references not followed. */
export const inlineStepsOf = (value: unknown): readonly RawRecord[] => {
  if (Array.isArray(value)) return value.flatMap(inlineStepsOf)
  if (!isRecord(value)) return []
  return [value, ...nestedStepListsOf(value).flatMap(inlineStepsOf)]
}

/** Whether a call names its automation by a template, so it may be any. */
const namesAnyAutomation = (name: string): boolean => name.includes('{{')

/** The template a `$ref` step runs, or the automation an `automation/call` step starts. */
export const stepReferenceOf = (step: RawRecord): StepReference | undefined => {
  if (typeof step['$ref'] === 'string') return { kind: 'template', name: step['$ref'] }
  if (step['type'] !== 'automation' || step['operator'] !== 'call') return undefined
  const props = isRecord(step['props']) ? step['props'] : {}
  const { name } = props
  if (typeof name !== 'string') return undefined
  return namesAnyAutomation(name) ? { kind: 'every-automation' } : { kind: 'automation', name }
}

const listOf = (app: RawRecord, key: 'actions' | 'automations'): readonly RawRecord[] => {
  const list = app[key]
  return Array.isArray(list) ? list.filter(isRecord) : []
}

/** The first entry of each name, as the runtime finds one, in declaration order. */
const byName = (entries: readonly RawRecord[]): ReadonlyMap<string, RawRecord> =>
  new Map(
    [...Map.groupBy(entries, (entry) => String(entry['name']))].flatMap(([name, [first]]) =>
      first === undefined ? [] : [[name, first] as const]
    )
  )

/** The templates and automations of one app, by name, read once for many walks. */
export interface StepWalker {
  /** Every step `automation` can run. */
  readonly fromAutomation: (automation: RawRecord) => readonly ReachedStep[]
  /**
   * Every step `template` can run, its variables taken from `vars` (the
   * template's own `variables` when absent).
   */
  readonly fromTemplate: (
    template: RawRecord,
    vars?: Readonly<Record<string, unknown>>
  ) => readonly ReachedStep[]
}

interface Index {
  readonly templates: ReadonlyMap<string, RawRecord>
  readonly automations: ReadonlyMap<string, RawRecord>
}

/**
 * The state a walk threads: what it entered, and what it found. Persistent
 * structures, so a step costs no copy of either: a long chain of templates is
 * walked in time close to its length, not its square.
 */
interface Walk {
  readonly entered: HashSet.HashSet<string>
  readonly found: Chunk.Chunk<ReachedStep>
}

/** The owners a walk went through, innermost first, sharing their tail with the enclosing position. */
interface Trail {
  readonly owner: StepOwner
  readonly outer: Trail | undefined
}

/** Where a walk is: the app read, the owners it went through, and their keys on this chain. */
interface Position {
  readonly index: Index
  readonly trail: Trail | undefined
  readonly chain: HashSet.HashSet<string>
}

/** The owners of a trail, outermost first. */
const throughOf = (trail: Trail | undefined): readonly StepOwner[] =>
  trail === undefined ? [] : [...throughOf(trail.outer), trail.owner]

const varsOf = (value: unknown): Readonly<Record<string, unknown>> => (isRecord(value) ? value : {})

/** A stable key for a template entered with a set of variables. */
const templateKey = (name: string, vars: Readonly<Record<string, unknown>>): string => {
  const entries = Object.entries(vars).toSorted(([a], [b]) => a.localeCompare(b))
  return `template:${name}:${JSON.stringify(entries)}`
}

const enter = (position: Position, owner: StepOwner): Position => ({
  index: position.index,
  trail: { owner, outer: position.trail },
  chain: HashSet.add(position.chain, `${owner.kind}:${owner.name}`),
})

const record = (walk: Walk, key: string): Walk => ({
  entered: HashSet.add(walk.entered, key),
  found: walk.found,
})

function walkTree(value: unknown, position: Position, walk: Walk): Walk {
  return inlineStepsOf(value).reduce((state, step) => visitStep(step, position, state), walk)
}

/** How a template is run: with which variables, and under which step name (a run keeps the caller's). */
interface TemplateRun {
  readonly template: RawRecord
  readonly vars: Readonly<Record<string, unknown>>
  readonly stepName?: unknown
}

/** The steps of a template run. */
function expandTemplate(run: TemplateRun, position: Position, walk: Walk): Walk {
  const body = substituteVars(run.template['action'], run.vars)
  if (!isRecord(body)) return walk
  const named = run.stepName === undefined ? body : { ...body, name: run.stepName }
  if (typeof named['$ref'] !== 'string') return walkTree(named, position, walk)
  // A template whose action runs another template: the variables carry on.
  return visitStep({ ...named, $vars: { ...run.vars, ...varsOf(named['$vars']) } }, position, walk)
}

function enterTemplate(step: RawRecord, name: string, position: Position, walk: Walk): Walk {
  const template = position.index.templates.get(name)
  if (template === undefined || HashSet.has(position.chain, `template:${name}`)) return walk
  const vars = { ...varsOf(template['variables']), ...varsOf(step['$vars']) }
  const key = templateKey(name, vars)
  if (HashSet.has(walk.entered, key)) return walk
  return expandTemplate(
    { template, vars, stepName: step['name'] },
    enter(position, { kind: 'template', name }),
    record(walk, key)
  )
}

function enterAutomation(name: string, position: Position, walk: Walk): Walk {
  const automation = position.index.automations.get(name)
  const key = `automation:${name}`
  if (automation === undefined || HashSet.has(walk.entered, key)) return walk
  return walkTree(
    automation['actions'],
    enter(position, { kind: 'automation', name }),
    record(walk, key)
  )
}

function visitStep(step: RawRecord, position: Position, walk: Walk): Walk {
  const reference = stepReferenceOf(step)
  if (reference?.kind === 'template') return enterTemplate(step, reference.name, position, walk)
  const found: Walk = {
    entered: walk.entered,
    found: Chunk.append(walk.found, { step, through: throughOf(position.trail) }),
  }
  if (reference === undefined) return found
  if (reference.kind === 'automation') return enterAutomation(reference.name, position, found)
  return [...position.index.automations.keys()].reduce(
    (state, name) => enterAutomation(name, position, state),
    found
  )
}

/** One reading of `app`'s templates and automations, for as many walks as needed. */
export const stepWalkerOf = (app: unknown): StepWalker => {
  const config = isRecord(app) ? app : {}
  const index: Index = {
    templates: byName(listOf(config, 'actions')),
    automations: byName(listOf(config, 'automations')),
  }
  return {
    fromAutomation: (automation) => {
      const self = `automation:${String(automation['name'])}`
      const start: Position = { index, trail: undefined, chain: HashSet.make(self) }
      const walk = walkTree(automation['actions'], start, {
        entered: HashSet.make(self),
        found: Chunk.empty(),
      })
      return Chunk.toReadonlyArray(walk.found)
    },
    fromTemplate: (template, vars) => {
      const name = String(template['name'])
      const values = vars ?? varsOf(template['variables'])
      const start: Position = {
        index,
        trail: undefined,
        chain: HashSet.make(`template:${name}`),
      }
      const walk = expandTemplate({ template, vars: values }, start, {
        entered: HashSet.make(templateKey(name, values)),
        found: Chunk.empty(),
      })
      return Chunk.toReadonlyArray(walk.found)
    },
  }
}

/** Whether `aiAccess` offers the entity to AI clients: `true`, or any object form. */
export const offersToAi = (access: unknown): boolean => access === true || isRecord(access)

/**
 * The variables of an action template offered to AI clients, as a client runs
 * it: each parameter (its whitelist and its variables) is the value the client
 * sends, read as run data (`{{name}}`), whatever default the template declares.
 */
export const offeredTemplateVars = (template: RawRecord): Readonly<Record<string, string>> => {
  const access = isRecord(template['aiAccess']) ? template['aiAccess'] : {}
  const whitelist = Array.isArray(access['whitelistFields'])
    ? access['whitelistFields'].map(String)
    : []
  const variables = isRecord(template['variables']) ? Object.keys(template['variables']) : []
  return Object.fromEntries(
    [...new Set([...whitelist, ...variables])].map((name) => [name, `{{${name}}}`])
  )
}

/** How a refusal names the templates and automations a step was reached through. */
export const describeThrough = (through: readonly StepOwner[]): string =>
  through.length === 0
    ? ''
    : ` (reached through ${through.map((owner) => `${owner.kind} '${owner.name}'`).join(', then ')})`
