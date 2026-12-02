/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The field types that hold a MOMENT: an instant on the timeline, as opposed
 * to a calendar day (`date`) or a time of day (`time`). `datetime` is the one
 * an author fills; `created-at`, `updated-at` and `deleted-at` are the ones the
 * engine writes itself.
 *
 * The four read alike wherever a moment is read rather than stored: they take
 * the same display options (`MomentDisplayFields`), and a relative day token
 * compared with one of them stands for the instant that day begins in the
 * instance zone. Storage, coercion and the empty value stay per type.
 */
export const MOMENT_FIELD_TYPES: ReadonlySet<string> = new Set([
  'datetime',
  'created-at',
  'updated-at',
  'deleted-at',
])

/** Whether a field type holds a moment. */
export const isMomentFieldType = (type: string | undefined): boolean =>
  type !== undefined && MOMENT_FIELD_TYPES.has(type)

/**
 * Whether the field named `name` among `fields` holds a moment: the predicate a
 * filter's relative dates are resolved with. A name `fields` does not declare
 * holds none.
 */
export const momentFieldReader =
  (
    fields: readonly { readonly name: string; readonly type?: string }[] | undefined
  ): ((name: string) => boolean) =>
  (name) =>
    isMomentFieldType(fields?.find((field) => field.name === name)?.type)
