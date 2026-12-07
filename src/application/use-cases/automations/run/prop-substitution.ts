/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Prop-substitution glue for the automation run loop.
 *
 * Extracted from `run-automation.ts` (P1.2 decomposition). Fills in an
 * action's authored `$env.X` references and `{{...}}` templates before the
 * action handler sees them, and looks up named templates from `app.actions[]`.
 *
 * Every value is filled in ONCE. `$env.X` is resolved in the authored text
 * only, as a value the template pass inserts without parsing it (see
 * `../authored-references`), and the props a step hands to a nested action
 * (a code action's `context.actions` call, a loop body, a path branch) are
 * final: they are never rendered again.
 */

import { referenceAuthoredValues } from '../authored-references'
import { renderActionProps, type RenderedActionProps } from './render-action-props'
import type { AuthoredReferenceValues } from '../authored-references'
import type { RuntimeActionTemplate, StepContext } from './types'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'
import type { App } from '@/domain/models/app'

/**
 * Locate a named template entry in `app.actions[]`. Returns undefined when
 * no template by that name is declared.
 */
export const findTemplate = (app: App, name: string): RuntimeActionTemplate | undefined =>
  (app.actions as ReadonlyArray<RuntimeActionTemplate> | undefined)?.find((t) => t.name === name)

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
 * against the run's template context. `code` actions skip this pass: their
 * handler renders `inputData` against its own context, and their source is
 * never a template.
 */
export const renderAuthoredTemplateProps = (
  action: Readonly<Record<string, unknown>>,
  context: Readonly<Record<string, unknown>>,
  templates: TemplateRenderer
): RenderedActionProps => {
  const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
  return String(action['type'] ?? '') === 'code'
    ? { props }
    : renderActionProps({
        type: String(action['type'] ?? ''),
        operator: String(action['operator'] ?? ''),
        authored: props,
        context,
        templates,
      })
}
