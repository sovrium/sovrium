/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Prop-substitution glue for the automation run loop.
 *
 * Kept apart from `run-automation.ts`. Fills in an
 * action's authored `$env.X` references and `{{...}}` templates before the
 * action handler sees them, and looks up named templates from `app.actions[]`.
 *
 * Every value is filled in ONCE. `$env.X` is resolved in the authored text
 * only, as a value the template pass inserts without parsing it (see
 * `../authored-references`), and the props a step hands to a nested action
 * (a code action's `context.actions` call, a loop body, a path branch) are
 * final: they are never rendered again.
 */

import { stepAtClock } from '@/domain/models/app/automations/condition-relative-date-service'
import { relativeDateClockAt } from '@/domain/models/app/pages/components/relative-date-filter'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { referenceAuthoredValues } from '../authored-references'
import { dateReadingOf } from '../date-reading'
import { renderActionProps, type RenderedActionProps } from './render-action-props'
import type { AuthoredReferenceValues } from '../authored-references'
import type { RuntimeActionTemplate, StepContext } from './types'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

/**
 * A step as written with the relative dates of its record filters (`$today`,
 * `$now-1h`) read on the clock of the server as the step starts. Read before
 * the template pass, so text a run brings in from outside is never one.
 */
export const withStepDates = (
  action: Readonly<Record<string, unknown>>,
  { app, processEnv }: Pick<StepContext, 'app' | 'processEnv'>
): Readonly<Record<string, unknown>> =>
  stepAtClock(
    action,
    dateReadingOf(app, relativeDateClockAt(serverNow(processEnv), instanceZoneId(processEnv)))
  )

/**
 * Locate a named template entry in `app.actions[]`, its relative dates read
 * ({@link withStepDates}). Returns undefined when no template by that name is
 * declared.
 */
export const findTemplate = (
  ctx: Pick<StepContext, 'app' | 'processEnv'>,
  name: string
): RuntimeActionTemplate | undefined => {
  const templates = ctx.app.actions as ReadonlyArray<RuntimeActionTemplate> | undefined
  const found = templates?.find((template) => template.name === name)
  return found === undefined ? undefined : { ...found, action: withStepDates(found.action, ctx) }
}

/**
 * Prepare AUTHORED config text — an action's props as written in the app
 * config, or a named template's body — for the template pass: its `$env.X`
 * (and, in a template, `$name`) references become values the pass inserts
 * without reading them. A value a template later brings in from outside (a
 * webhook body, a form submission, a record field, a step output) is never
 * scanned for `$env.`: a caller who sends `$env.SECRET_TOKEN` gets those
 * characters back, not the secret.
 */
export const referenceAuthoredProps = <A>(
  authored: A,
  ctx: Pick<StepContext, 'envLookup'>,
  vars?: AuthoredReferenceValues['vars']
): A => referenceAuthoredValues(authored, { envLookup: ctx.envLookup, vars })

/**
 * Render a named template's authored props for handler dispatch, once,
 * against the run's template context. `kept` names the props the caller's
 * handler fills in itself.
 */
export const renderAuthoredTemplateProps = (
  action: Readonly<Record<string, unknown>>,
  context: Readonly<Record<string, unknown>>,
  templates: TemplateRenderer,
  kept: readonly string[] = []
): RenderedActionProps =>
  renderActionProps({
    type: String(action['type'] ?? ''),
    operator: String(action['operator'] ?? ''),
    authored: action['props'] ?? {},
    context,
    templates,
    kept,
  })
