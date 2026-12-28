/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { substituteVarsInString } from '@/domain/models/app/automations/reachable-steps-service'
import {
  MAX_EXPANDED_STEPS,
  expandedStepCount,
  expansionBoundRefusal,
} from '@/domain/models/app/automations/step-expansion-bound-service'
import { EMPTY_RUN_ACCUMULATOR, type RunAccumulator } from './run/types'
import { holdPrograms, isHeldProgram, referencedScope } from './step-program'

/**
 * An action template as declared in `app.actions[]`. Re-typed locally as a
 * shallow read-only structure so the expansion helper does not need to
 * depend on the encoded/decoded schema types from the domain layer.
 */
export interface ActionTemplateLike {
  readonly name: string
  readonly action: Readonly<Record<string, unknown>>
  readonly variables?: Readonly<Record<string, unknown>>
}

/** A `{{…}}` expression, as the template engine reads one. */
const MUSTACHE = /\{\{[\s\S]*?\}\}/g

/** A known `$name` → the reference an inline template reads it by (`{{$vars.name}}`). */
const referenceVarsInString = (input: string, vars: Readonly<Record<string, unknown>>): string => {
  const known = (name: string): boolean => Object.prototype.hasOwnProperty.call(vars, name)
  const expressions = input.match(MUSTACHE) ?? []
  return input
    .split(MUSTACHE)
    .map((text, index) => {
      const outside = text.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, name: string) =>
        known(name) ? `{{$vars.${name}}}` : match
      )
      const expression = expressions[index]
      return expression === undefined
        ? outside
        : outside +
            expression.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, name: string) =>
              known(name) && name !== 'vars' && name !== 'env' ? `$vars.${name}` : match
            )
    })
    .join('')
}

/**
 * `$varName` substitution over a template's action body for the run loop. An
 * inline template's text (`{ inline }` — rendered by its handler against
 * `data`, never by the generic pass) keeps each `$name` as a `{{$vars.name}}`
 * reference instead, read from the step's variables once the run resolved
 * them. A program was set apart before, with its variables (`step-program`):
 * it is left whole. Every other string gets the value as text.
 */
const substituteForRun = (value: unknown, vars: Readonly<Record<string, unknown>>): unknown => {
  if (typeof value === 'string') return substituteVarsInString(value, vars)
  if (Array.isArray(value)) return value.map((item) => substituteForRun(item, vars))
  if (value === null || typeof value !== 'object' || isHeldProgram(value)) return value
  const entries = Object.entries(value as Record<string, unknown>)
  return Object.fromEntries(
    entries.map(([key, child]) => [
      key,
      key === 'inline' && typeof child === 'string'
        ? referenceVarsInString(child, vars)
        : substituteForRun(child, vars),
    ])
  )
}

type Json = Readonly<Record<string, unknown>>

/**
 * Resolve one `$ref` action by looking up its template in `app.actions[]` and
 * applying any `$vars` overrides on top of the template's declared
 * `variables` defaults, on a chain of templates already being expanded.
 *
 * A template whose action runs another template is followed, the variables
 * carrying on (the inner step's own `$vars` on top), and so are the `$ref`
 * steps of a template's branches and loop bodies: a run reaches every step
 * the decode-time rules judge (`reachable-steps-service`). A template already
 * on the chain is left as it is, so a cycle of references ends.
 *
 * Returns the original action unchanged if the referenced template is
 * missing: the schema-level cross-validation filter in {@link AppSchema}
 * catches missing templates at startup, so here we only need a defensive
 * fallback.
 */
const expandRef = (
  rawAction: Json,
  templates: ReadonlyArray<ActionTemplateLike>,
  chain: ReadonlySet<string>
): Json => {
  const refName = String(rawAction['$ref'] ?? '')
  const template = templates.find((t) => t.name === refName)
  if (!template || chain.has(refName)) return rawAction

  const overrides = rawAction['$vars'] as Record<string, unknown> | undefined
  const merged = { ...(template.variables ?? {}), ...(overrides ?? {}) }
  const held = holdPrograms(template.action, referencedScope(refName, merged))
  const expanded = substituteForRun(held, merged) as Record<string, unknown>
  const next = new Set([...chain, refName])

  // Preserve the caller-supplied step name so run-history references the
  // automation's perspective ("sendNotify"), not the template's
  // ("notify").
  const named = { ...expanded, name: rawAction['name'] ?? expanded['name'] }
  if (expanded['type'] === 'ref') {
    const inner = expanded['$vars'] as Record<string, unknown> | undefined
    return expandRef({ ...named, $vars: { ...merged, ...(inner ?? {}) } }, templates, next)
  }
  // The merged variables ride along as `$vars`: the step resolves them against
  // the run for the references an inline template kept.
  return { ...expandAction(named, templates, next), $vars: merged }
}

/** One action with every `$ref` it holds expanded, on a chain of templates. */
const expandAction = (
  action: Json,
  templates: ReadonlyArray<ActionTemplateLike>,
  chain: ReadonlySet<string>
): Json => {
  if (action['type'] === 'ref') return expandRef(action, templates, chain)

  if (action['type'] === 'path') {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const paths = (props['paths'] as ReadonlyArray<Record<string, unknown>> | undefined) ?? []
    const expandedPaths = paths.map((branch) => ({
      ...branch,
      actions: ((branch['actions'] as ReadonlyArray<Json>) ?? []).map((child) =>
        expandAction(child, templates, chain)
      ),
    }))
    return { ...action, props: { ...props, paths: expandedPaths } }
  }

  if (action['type'] === 'loop') {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const loopActions = (props['actions'] as ReadonlyArray<Json> | undefined) ?? []
    return {
      ...action,
      props: {
        ...props,
        actions: loopActions.map((child) => expandAction(child, templates, chain)),
      },
    }
  }

  return action
}

/**
 * Expand every `$ref` action in an automation's action list.
 *
 * Recursive: also expands refs nested inside `path.props.paths[].actions`
 * and `loop.props.actions`, and inside the templates a ref runs. Every program
 * the steps hold is set apart first (`step-program`): a reader of the steps,
 * which runs none, shows them with `showPrograms`.
 */
export const expandRefActions = (
  actions: ReadonlyArray<Json>,
  templates: ReadonlyArray<ActionTemplateLike>
): ReadonlyArray<Json> =>
  actions.map((action) => expandAction(holdPrograms(action), templates, new Set()))

/**
 * The refusal of a run whose steps expand past the engine's bound
 * (`step-expansion-bound-service`), templates inlined at each use, or
 * `undefined`. Read before {@link expandRefActions}, so an oversized
 * expansion is never built.
 */
export const expansionRefusalOf = (
  automationName: string,
  actions: ReadonlyArray<Json>,
  templates: ReadonlyArray<ActionTemplateLike>
): string | undefined => {
  const byName = new Map(
    templates.toReversed().map((template) => [template.name, { action: template.action }])
  )
  return expandedStepCount(actions, { templates: byName }) > MAX_EXPANDED_STEPS
    ? expansionBoundRefusal('Automation', automationName)
    : undefined
}

/**
 * An automation's steps with every `$ref` expanded against `app.actions[]`,
 * BEFORE the run loop: the dispatch registry never sees the synthetic ref
 * shape, only each template's action with its `$vars` substituted. A run
 * expanding past the engine's bound runs no step: `refused` is the failed
 * run it ends as, with the decode's sentence.
 */
export const expandAutomationRun = (
  app: { readonly actions?: ReadonlyArray<unknown> | undefined },
  automation: { readonly name: string; readonly actions: ReadonlyArray<unknown> }
): { readonly actions: ReadonlyArray<Json>; readonly refused?: RunAccumulator } => {
  const actions = automation.actions as ReadonlyArray<Json>
  const templates = (app.actions ?? []) as ReadonlyArray<ActionTemplateLike>
  const refusal = expansionRefusalOf(automation.name, actions, templates)
  return refusal === undefined
    ? { actions: expandRefActions(actions, templates) }
    : {
        actions: [],
        refused: { ...EMPTY_RUN_ACCUMULATOR, runStatus: 'failure', runError: refusal },
      }
}
