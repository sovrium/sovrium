/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { fillTemplateText } from '@/domain/models/app/pages/template-input-service'
import { interpolateTemplateVariables } from '@/domain/models/app/pages/template-variable-service'
import { toKebabCase } from '@/presentation/design/string-utils'
import type { ComponentEntry } from '@/presentation/render/resolve/component-rewrite'

/**
 * Substitutes variable values in a value
 *
 * Replaces `$variableName` patterns with actual variable values.
 * Supports both full replacement ($title → 'Welcome') and partial replacement
 * within strings ($price/month → '49/month').
 *
 * @param value - Value that may contain variable placeholders
 * @param vars - Variables for substitution
 * @returns Value with variables replaced
 *
 * @example
 * ```typescript
 * substituteVariableValues('$title', { title: 'Hello' }) // 'Hello'
 * substituteVariableValues('$price/month', { price: '49' }) // '49/month'
 * substituteVariableValues('static', { title: 'Hello' }) // 'static'
 * substituteVariableValues(123, { title: 'Hello' })       // 123
 * ```
 */
export function substituteVariableValues(value: unknown, vars?: Record<string, unknown>): unknown {
  if (typeof value !== 'string') {
    return value
  }

  if (!vars || !value.includes('$')) {
    return value
  }

  return interpolateTemplateVariables(value, vars)
}

/**
 * Substitutes variables in component children recursively
 *
 * Pure function that walks through the children tree and replaces $variable
 * placeholders with actual values from the vars object.
 *
 * @param children - Array of children (can be strings or components)
 * @param vars - Variables for substitution
 * @returns Children with variables substituted
 *
 * @example
 * ```typescript
 * substituteChildrenVariables(
 *   [
 *     '$greeting',
 *     { type: 'span', content: '$name' }
 *   ],
 *   { greeting: 'Hello', name: 'World' }
 * )
 * // ['Hello', { type: 'span', content: 'World' }]
 * ```
 */
export function substituteChildrenVariables<T extends ComponentEntry>(
  children: ReadonlyArray<T> | undefined,
  vars?: Record<string, unknown>
): ReadonlyArray<T> | undefined {
  // A non-list is the `$children` slot marker of a template node: it is
  // filled by the placement's own components, which never take the vars.
  if (!Array.isArray(children) || !vars) {
    return children
  }

  return children.map((child) => {
    // If child is a string, apply variable substitution
    if (typeof child === 'string') {
      const substituted = substituteVariableValues(child, vars)
      return substituted as string
    }

    // If child is a component, recursively substitute in its props, children and content
    const substitutedProps = substitutePropsVariables(child.props, vars)
    const substitutedChildren = substituteChildrenVariables(child.children, vars)
    const substitutedContent =
      typeof child.content === 'string'
        ? (substituteVariableValues(child.content, vars) as string)
        : child.content

    return {
      ...child,
      ...substituteOptionValues(child, vars),
      ...substituteActiveMarker(child, vars),
      ...substitutePlacementValues(child, vars),
      props: substitutedProps,
      children: substitutedChildren,
      content: substitutedContent,
    }
  })
}

/**
 * The keys of a node this module substitutes on their own terms (`props`
 * normalises its attribute names, `children` recurses node by node, the
 * current-item marker and a nested placement's values have their own pass),
 * plus the ones that say WHAT the node is, which stay as written: its type, its
 * element, and the template a nested placement names.
 */
const NODE_KEYS_KEPT_APART: ReadonlySet<string> = new Set([
  'props',
  'children',
  'content',
  'activeWhen',
  'activeProps',
  'vars',
  'variables',
  'type',
  'element',
  'component',
  '$ref',
])

/**
 * Substitutes the placement's variables into every other option a node of a
 * template carries, at any depth: a code block's `filename`, a table's
 * `columns[].label`, a list's empty message. One string pass per value
 * (`fillTemplateText`, the walk a template declaring inputs goes through), so a
 * value inserted is never read a second time, a name the placement does not
 * pass stays as written (a `$record.*` binding is still a binding), and object
 * keys are never substituted.
 *
 * @param node - a template node (the root's options, or a child)
 * @param vars - the placement's values
 * @returns only the substituted options, to spread over the node
 */
export function substituteOptionValues(
  node: object,
  vars?: Record<string, unknown>
): Record<string, unknown> {
  if (!vars) return {}
  const options = Object.entries(node).filter(([key]) => !NODE_KEYS_KEPT_APART.has(key))
  return Object.fromEntries(
    options.map(([key, value]) => [
      key,
      fillTemplateText(value, (text) => substituteVariableValues(text, vars) as string),
    ])
  )
}

/** The two keys a placement passes its values under. */
const PLACEMENT_VALUE_KEYS = ['vars', 'variables'] as const

/** Every string under `value` with `vars` substituted; keys are left as written. */
function substituteValuesDeep(value: unknown, vars: Record<string, unknown>): unknown {
  if (typeof value === 'string') return substituteVariableValues(value, vars)
  if (Array.isArray(value)) return value.map((item: unknown) => substituteValuesDeep(item, vars))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, substituteValuesDeep(entry, vars)])
  )
}

/**
 * Substitutes the enclosing template's variables into the values a placement
 * written inside it passes on, returning only the keys the node carries.
 *
 * A template placing another one (`{ component: cta, vars: { text: 'Choose
 * $plan' } }` inside `plan-card`) feeds the inner template from its own
 * variables, so each placement of the outer template passes its own values
 * down. Only the values WRITTEN in the template are read: what a page passed
 * the outer template arrives here already substituted into them, in one pass,
 * and is never read a second time. Names are left as written: they are the
 * inner template's variables, not attributes.
 */
export function substitutePlacementValues(
  node: object,
  vars?: Record<string, unknown>
): Record<string, unknown> {
  // A list names no placement, so it reads as the empty node it always drew.
  const record: Readonly<Record<string, unknown>> = isRecord(node) ? node : {}
  const placed = record['component'] ?? record['$ref']
  if (!vars || typeof placed !== 'string') return {}
  return Object.fromEntries(
    PLACEMENT_VALUE_KEYS.flatMap((key) => {
      const value = record[key]
      return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? [[key, substituteValuesDeep(value, vars)]]
        : []
    })
  )
}

/** The two keys of the current-item marker, which compare and merge placement vars. */
const ACTIVE_MARKER_KEYS = ['activeWhen', 'activeProps'] as const

/**
 * Substitutes placement variables into a node's current-item marker
 * (`activeWhen` and `activeProps`), returning only the keys the node carries.
 *
 * A shared template marks the item its PLACEMENT names — `activeWhen: { value:
 * '$current', equals: 'home' }` placed with `vars: { current: 'home' }` — so the
 * marker must read the vars like `props` does. Without this the comparison saw
 * the literal text `$current` and no item of a shared nav was ever current.
 * Tokens that are not placement vars (`$query.*`, `$window.*`) are left as
 * written for the passes that resolve them.
 *
 * @example
 * ```typescript
 * substituteActiveMarker(
 *   { activeWhen: { value: '$current', equals: 'home' } },
 *   { current: 'home' }
 * )
 * // { activeWhen: { value: 'home', equals: 'home' } }
 * ```
 */
export function substituteActiveMarker(
  node: object,
  vars?: Record<string, unknown>
): Record<string, unknown> {
  if (!vars) return {}
  const record: Readonly<Record<string, unknown>> = isRecord(node) ? node : {}
  return Object.fromEntries(
    ACTIVE_MARKER_KEYS.flatMap((key) => {
      const value = record[key]
      return isRecord(value) ? [[key, substitutePropsVariables(value, vars)]] : []
    })
  )
}

/**
 * Converts camelCase prop names to kebab-case for HTML attributes
 *
 * React JSX expects certain attributes in kebab-case (aria-*, data-*),
 * but our schema may define them in camelCase for convenience.
 * This function normalizes prop names to the format React expects.
 *
 * Handles both camelCase (ariaLabel) and already-kebab-case (aria-label) inputs.
 * If prop is already in kebab-case, it returns unchanged to avoid double-conversion.
 *
 * @param key - Property key (potentially in camelCase or kebab-case)
 * @returns Normalized key (kebab-case for aria/data attributes)
 *
 * @example
 * ```typescript
 * normalizeAriaDataProps('ariaLabel') // 'aria-label'
 * normalizeAriaDataProps('aria-label') // 'aria-label' (unchanged)
 * normalizeAriaDataProps('dataTestId') // 'data-test-id'
 * normalizeAriaDataProps('data-test-id') // 'data-test-id' (unchanged)
 * normalizeAriaDataProps('className') // 'className' (unchanged)
 * ```
 */
function normalizeAriaDataProps(key: string): string {
  // Convert ariaLabel → aria-label, dataTestId → data-test-id
  // Check if fifth character is uppercase letter (not hyphen or other character)
  // to avoid double-conversion (aria-label → aria--label)
  if (key.startsWith('aria') && key.length > 4 && key[4] !== undefined && /[A-Z]/.test(key[4])) {
    // ariaLabel → aria-label
    const suffix = key.slice(4) // 'Label'
    const kebabSuffix = toKebabCase(suffix) // 'label'
    return `aria-${kebabSuffix}`
  }

  if (key.startsWith('data') && key.length > 4 && key[4] !== undefined && /[A-Z]/.test(key[4])) {
    // dataTestId → data-test-id
    const suffix = key.slice(4) // 'TestId'
    const kebabSuffix = toKebabCase(suffix) // 'test-id'
    return `data-${kebabSuffix}`
  }

  return key
}

/**
 * Substitutes variables in props recursively
 *
 * Walks through props object and replaces all $variable strings with actual values.
 * Handles nested objects (e.g., style props) recursively, and every string a
 * list holds, at any depth (`visibility: { roles: ['$role'] }`), the names
 * inside a list left as written.
 * Supports variable substitution in string values, including partial substitution
 * within strings (e.g., 'box-$variant' → 'box-primary').
 * Normalizes aria* and data* prop names to kebab-case for React compatibility.
 *
 * @param props - Component props that may contain variable placeholders
 * @param vars - Variables for substitution
 * @returns Props with variables replaced and prop names normalized
 *
 * @example
 * ```typescript
 * const vars = { variant: 'primary', boxId: 'main-box', label: 'Main content' }
 * const props = {
 *   className: 'box-$variant',
 *   id: '$boxId',
 *   ariaLabel: '$label'
 * }
 * substitutePropsVariables(props, vars)
 * // {
 * //   className: 'box-primary',
 * //   id: 'main-box',
 * //   'aria-label': 'Main content'
 * // }
 * ```
 */
export function substitutePropsVariables(
  props: Record<string, unknown> | undefined,
  vars?: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (!props || !vars) {
    return props
  }

  // Use functional Object.entries + reduce for immutable transformation
  return Object.entries(props).reduce<Record<string, unknown>>((acc, [key, value]) => {
    // Normalize aria/data prop names (ariaLabel → aria-label)
    const normalizedKey = normalizeAriaDataProps(key)

    if (typeof value === 'string') {
      // Handle partial substitution within strings (e.g., 'box-$variant' → 'box-primary')
      return { ...acc, [normalizedKey]: interpolateTemplateVariables(value, vars) }
    } else if (isRecord(value)) {
      // Recursively handle nested objects (like style props)
      return {
        ...acc,
        [normalizedKey]: substitutePropsVariables(value, vars),
      }
    } else if (Array.isArray(value)) {
      return { ...acc, [normalizedKey]: substituteValuesDeep(value, vars) }
    } else {
      return { ...acc, [normalizedKey]: value }
    }
  }, {})
}
