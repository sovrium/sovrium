/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The structured `data-*` values of a drawer `repeat` copy — an island's props,
 * a press's input, a confirm gate — filled from the copy's scopes as VALUES of
 * the parsed structure, never as JSON text.
 *
 * A token filled into the JSON text would let the value it brings close the
 * string it sits in and write keys of its own. Filled leaf by leaf, the value
 * stays one string, whatever it holds, and `JSON.stringify` writes it back.
 *
 * A leaf under a key ending in `Html` is author markup, so the value it
 * receives is escaped into it as text; the author's markup around it is left as
 * written. A leaf carrying no token is left exactly as written. A button's
 * action, which names where a request goes, is filled by the navigation rule
 * instead (`scopedActionConfig`), the way the server fills it.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { substituteScopedVars } from '@/domain/models/app/pages/substitute-record-vars'

/** Per namespace, the fields a copy's tokens resolve against. */
type Scopes = Readonly<Record<string, Readonly<Record<string, unknown>>>>

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  Object.prototype.toString.call(value) === '[object Object]'

/**
 * A parsed structured value, every string leaf that carries a token filled from
 * `scopes` (see the module note). `key` is the key the value sits under.
 */
export function filledStructuredValue(value: unknown, scopes: Scopes, key?: string): unknown {
  if (typeof value === 'string') {
    if (!value.includes('$')) return value
    const markup = key?.endsWith('Html') === true
    return substituteScopedVars(value, scopes, markup ? escapeHtmlAttribute : undefined)
  }
  if (Array.isArray(value)) return value.map((item) => filledStructuredValue(item, scopes, key))
  if (!isPlainObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, filledStructuredValue(item, scopes, name)])
  )
}

/** Does this attribute value read as a JSON object or array? */
export const isStructuredText = (source: string): boolean => /^\s*[[{]/.test(source)

/**
 * A structured attribute value, parsed, filled leaf by leaf and serialised
 * again; `undefined` when it does not parse, which the caller keeps as written
 * rather than filling it as text.
 */
export function filledStructuredText(source: string, scopes: Scopes): string | undefined {
  try {
    return JSON.stringify(filledStructuredValue(JSON.parse(source) as unknown, scopes))
  } catch {
    return undefined
  }
}
