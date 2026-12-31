/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The plain `$name` substitution of a component template's text: the pass the
 * renderer applies to every template string a declared input does not fill,
 * and the one the startup checks read a placement through, so a placement is
 * checked as the node it draws.
 *
 *  - `$name | default: 'text'` (or `"text"`) takes the variable's text, or the
 *    default when it is missing, empty of a value, or structured;
 *  - `$name` anywhere in the string takes a scalar's text; a missing or
 *    structured value keeps the token as written. `$icon` never matches inside
 *    `$iconColor`.
 *
 * Both forms read a dotted path (`$user.name`) into the variables.
 */

/** The value at a dot-separated path under `vars`, `undefined` when any step is missing. */
const valueAtPath = (vars: Readonly<Record<string, unknown>>, path: string): unknown =>
  path.split('.').reduce<unknown>((current, part) => {
    if (current === null || typeof current !== 'object') return undefined
    return (current as Record<string, unknown>)[part]
  }, vars)

/** Whether a resolved value has no text to stand for (missing, null, or structured). */
const hasNoText = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'object'

const WITH_DEFAULT =
  /\$([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*)\s*\|\s*default:\s*['"]([^'"]*)['"]/g
const PLAIN = /\$([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*)(?![a-zA-Z0-9_.])/g

/**
 * `text` with each `$name` (and `$name | default: '…'`) the variables fill
 * replaced by its text.
 *
 * @example
 * ```typescript
 * interpolateTemplateVariables('$price/month', { price: '49' }) // '49/month'
 * interpolateTemplateVariables('ca$k', { k: 'rd' }) // 'card'
 * interpolateTemplateVariables("$f | default: 'card'", {}) // 'card'
 * ```
 */
export const interpolateTemplateVariables = (
  text: string,
  vars: Readonly<Record<string, unknown>>
): string =>
  text
    .replace(WITH_DEFAULT, (_, path: string, fallback: string) => {
      const resolved = valueAtPath(vars, path)
      return hasNoText(resolved) ? fallback : String(resolved)
    })
    .replace(PLAIN, (token, path: string) => {
      const resolved = valueAtPath(vars, path)
      return hasNoText(resolved) ? token : String(resolved)
    })
