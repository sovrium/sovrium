/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { expandTemplateInputs, substitutableInputsOf } from './template-input-service'
import { interpolateTemplateVariables } from './template-variable-service'

/**
 * The node one placement of a component template draws, its values filled in as
 * the renderer fills them. Shared by every rule that judges a template where it
 * is placed rather than as it is written.
 */

/** The value a whole-string `$name` (or `$name.path`) placeholder stands for under `vars`, if it names one. */
const varValue = (text: string, vars: Readonly<Record<string, unknown>>): unknown => {
  const [head = '', ...path] = text.slice(1).split('.')
  if (!text.startsWith('$') || !(head in vars)) return undefined
  return path.reduce<unknown>(
    (value, key) => (isRecord(value) ? value[key] : undefined),
    vars[head]
  )
}

/**
 * A template without declared inputs, with the placement's `vars` filled in by
 * the renderer's own text substitution ({@link interpolateTemplateVariables}):
 * `$name` anywhere in a string and `$name | default: '…'`. A string that is
 * one `$name` standing for a structured value takes the value. The renderer
 * substitutes a template's `props`, `children` and `content`; every string is
 * read here, so a key the renderer draws as written is judged as filled too.
 */
const withVars = (node: unknown, vars: Readonly<Record<string, unknown>>): unknown => {
  if (typeof node === 'string') {
    const whole = varValue(node, vars)
    return isRecord(whole) || Array.isArray(whole)
      ? whole
      : interpolateTemplateVariables(node, vars)
  }
  if (Array.isArray(node)) return node.map((entry) => withVars(entry, vars))
  if (!isRecord(node)) return node
  return Object.fromEntries(
    Object.entries(node).map(([key, child]) => [key, withVars(child, vars)])
  )
}

/** The values a placement passes its template, under `variables` or `vars`, as the renderer reads them. */
export const placementVars = (
  node: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const passed = node['variables'] ?? node['vars']
  return isRecord(passed) ? passed : {}
}

/**
 * The node a placement draws of `template`: a template that declares inputs is
 * expanded by the renderer's own pass ({@link expandTemplateInputs}), its text
 * between the declared names filled with the placement's other values; any
 * other template takes {@link withVars}.
 */
export const placedNode = (template: unknown, vars: Readonly<Record<string, unknown>>): unknown => {
  const inputs = isRecord(template) ? substitutableInputsOf(template) : undefined
  if (!isRecord(template) || inputs === undefined) return withVars(template, vars)
  const undeclared = Object.fromEntries(Object.entries(vars).filter(([name]) => !inputs.has(name)))
  return expandTemplateInputs(template, inputs, vars, (text) =>
    interpolateTemplateVariables(text, undeclared)
  ).node
}
