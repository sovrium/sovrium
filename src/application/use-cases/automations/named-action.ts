/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A named action of the app (`actions[]`) filled in for a script that calls it
 * with `context.actions.ref('<name>', vars)`, whoever wrote the script.
 *
 * What the configuration says is written as it is: `$env.NAME`, and the default
 * of a variable the caller leaves out. What the CALLER passes is a value, which
 * the template pass inserts without reading it, and which a program takes as one
 * or not at all (`./step-program`).
 */

import {
  authoredReferenceRoots,
  fillAuthoredReferences,
  referenceAuthoredValues,
  type AuthoredReferenceValues,
} from './authored-references'
import { renderAuthoredTemplateProps } from './run/prop-substitution'
import { calledScope, holdPrograms } from './step-program'
import type { RenderedActionProps } from './run/render-action-props'
import type { RuntimeActionTemplate } from './run/types'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

type Values = Readonly<Record<string, unknown>>

/** What a call to a named action is filled in from. */
interface NamedActionCall {
  readonly envLookup: AuthoredReferenceValues['envLookup']
  /** The variables the caller passed. */
  readonly passed: Values
  /** What its templates read, beside the environment and its variables. */
  readonly context: Values
  readonly templates: TemplateRenderer
  /** The props its handler fills in itself (`selfFilledPropsFor`). */
  readonly kept?: readonly string[]
}

/** A named action, filled in. */
interface FilledNamedAction {
  /** The variables it runs with: what the caller passed, over the defaults. */
  readonly vars: Values
  /**
   * The action with every reference written in, for whoever reads what it is;
   * under `$configuredProps`, its props with what the caller passed still a
   * template, which tells the configuration's own words from the caller's.
   */
  readonly action: Values
  /** The action as its template pass reads it. */
  readonly authored: Values
  /** What that pass read: the environment, its variables and the caller's context. */
  readonly context: Values
  /** Its props as its handler gets them, or why it does not run. */
  readonly rendered: RenderedActionProps
}

/** The named action `template`, filled in for one call. */
export const fillNamedAction = (
  template: RuntimeActionTemplate,
  { envLookup, passed, context: around, templates, kept }: NamedActionCall
): FilledNamedAction => {
  const variables = template.variables ?? {}
  const defaults = fillAuthoredReferences(variables, { envLookup })
  const vars = { ...defaults, ...passed }
  const held = holdPrograms(template.action, calledScope(template.name, variables, passed))
  const authored = referenceAuthoredValues(held, { envLookup, vars })
  const context = { ...around, ...authoredReferenceRoots({ envLookup, vars }) }
  const configured = referenceAuthoredValues(
    fillAuthoredReferences(held['props'] ?? {}, {
      envLookup,
      vars: withoutPassed(defaults, passed),
    }),
    { envLookup, vars: passed }
  )
  return {
    vars,
    action: {
      ...fillAuthoredReferences(held, { envLookup, vars }),
      $configuredProps: configured,
    },
    authored,
    context,
    rendered: renderAuthoredTemplateProps(authored, context, templates, kept),
  }
}

/** The defaults the caller left standing. */
const withoutPassed = (defaults: Values, passed: Values): Values =>
  Object.fromEntries(Object.entries(defaults).filter(([name]) => !Object.hasOwn(passed, name)))
