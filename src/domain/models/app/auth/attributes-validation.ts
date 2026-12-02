/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values an administrator sends to `set-user-attributes`, each judged
 * against its `auth.attributes` declaration (type, options), an undeclared
 * name refused, `null` clearing one. The references a rule or a filter makes
 * are checked in `tables/attribute-reference-validation.ts`.
 */

import { parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'
import type { AuthAttribute } from './attributes'

/** What a write of attribute values decides: the values to keep, or the refusal naming one. */
export type AttributeWriteVerdict =
  | { readonly ok: true; readonly values: Readonly<Record<string, string | number | boolean>> }
  | { readonly ok: false; readonly attribute: string; readonly message: string }

/** Whether `value` fits the declaration, or the sentence saying what it should be. */
const fitOf = (declared: AuthAttribute, value: unknown): string | undefined => {
  if (declared.type === 'single-select') {
    return typeof value === 'string' && declared.options.includes(value)
      ? undefined
      : `one of ${declared.options.join(', ')}`
  }
  const fit = SCALAR_FITS[declared.type]
  return fit.admits(value) ? undefined : fit.wanted
}

/** What each scalar type takes, and how a refusal names it. */
const SCALAR_FITS: Readonly<
  Record<
    Exclude<AuthAttribute['type'], 'single-select'>,
    { readonly admits: (value: unknown) => boolean; readonly wanted: string }
  >
> = {
  number: {
    admits: (value) => typeof value === 'number' && Number.isFinite(value),
    wanted: 'a number',
  },
  boolean: { admits: (value) => typeof value === 'boolean', wanted: 'true or false' },
  'single-line-text': {
    admits: (value) => typeof value === 'string' && value.length <= 1000,
    wanted: 'a line of text of at most 1000 characters',
  },
}

/**
 * The account's attributes after an administrator's write: `current` with
 * each sent value set, `null` clearing it. Refused whole, naming the first
 * attribute the app does not declare or a value its declaration does not take.
 */
export const validateAttributeWrite = (
  declared: readonly AuthAttribute[],
  current: Readonly<Record<string, unknown>>,
  sent: unknown
): AttributeWriteVerdict => {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) {
    return { ok: false, attribute: 'attributes', message: '`attributes` must be an object.' }
  }
  const entries = Object.entries(sent as Readonly<Record<string, unknown>>)
  const refusal = entries
    .map(([name, value]) => {
      const declaration = declared.find((attribute) => attribute.name === name)
      if (declaration === undefined) {
        return { name, message: `The attribute "${name}" is not declared in auth.attributes.` }
      }
      if (value === null) return undefined
      const wanted = fitOf(declaration, value)
      return wanted === undefined
        ? undefined
        : { name, message: `The attribute "${name}" takes ${wanted}.` }
    })
    .find((entry) => entry !== undefined)
  if (refusal !== undefined) {
    return { ok: false, attribute: refusal.name, message: refusal.message }
  }
  const kept = Object.entries({ ...current, ...Object.fromEntries(entries) }).filter(
    ([name, value]) =>
      value !== null &&
      declared.some((attribute) => attribute.name === name) &&
      ['string', 'number', 'boolean'].includes(typeof value)
  )
  return { ok: true, values: Object.fromEntries(kept) as Record<string, string | number | boolean> }
}

/**
 * An account's stored attributes as the scalars they hold: a `jsonb` object on
 * PostgreSQL, JSON text on SQLite, NULL for none. Anything unreadable, and any
 * entry that is not a scalar, is left out: the account holds no such value.
 */
export const storedAttributesOf = (
  stored: unknown
): Readonly<Record<string, string | number | boolean>> => {
  const object =
    typeof stored === 'string'
      ? parseJsonObjectCell(stored)
      : typeof stored === 'object' && stored !== null && !Array.isArray(stored)
        ? (stored as Readonly<Record<string, unknown>>)
        : undefined
  return Object.fromEntries(
    Object.entries(object ?? {}).filter(([, value]) =>
      ['string', 'number', 'boolean'].includes(typeof value)
    )
  ) as Record<string, string | number | boolean>
}
