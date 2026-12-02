/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { namesCurrentUser, valueNamesCurrentUser } from '@/domain/models/app/current-user-mention'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type {
  CurrentUserPath,
  CurrentUserRef,
} from '@/domain/models/app/pages/components/data-source'

/**
 * Pure parser that converts the string-template sugar used in YAML / JSON
 * configs into a typed `CurrentUserRef` discriminated-union value.
 *
 * Supported templates:
 * - `$currentUser.id`               → scalar 'id'
 * - `$currentUser.email`            → scalar 'email'
 * - `$currentUser.role`             → scalar 'role'
 * - `$currentUser.isUnrestricted`   → scalar 'isUnrestricted'
 * - `$currentUser.activeAssignment` → activeAssignment
 * - `$currentUser.assignments.<tableSlug>` → assignment with tableSlug
 * - `$currentUser.assignments.<tableSlug>.<role>` → the same, kept to one grant role
 * - `$currentUser.attributes.<name>` → a value declared in `auth.attributes`
 *
 * Returns `undefined` for any string that is not a recognized
 * `$currentUser` template.
 */
export const parseCurrentUserRef = (raw: unknown): CurrentUserRef | undefined => {
  if (typeof raw !== 'string') return undefined
  if (!raw.startsWith('$currentUser.')) return undefined

  const path = parseCurrentUserPath(raw.slice('$currentUser.'.length))
  if (!path) return undefined
  return { kind: 'currentUser', path }
}

/**
 * True when the provided value is already a typed `$currentUser`
 * reference (object form), or a string template that resolves to one.
 */
export const isCurrentUserRef = (value: unknown): value is CurrentUserRef | string => {
  if (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    (value as { kind: string }).kind === 'currentUser'
  ) {
    return true
  }
  return parseCurrentUserRef(value) !== undefined
}

/**
 * Normalizes either a typed ref object or its string-template sugar into
 * a single `CurrentUserRef`. Returns `undefined` when the input is neither.
 */
export const normalizeCurrentUserRef = (value: unknown): CurrentUserRef | undefined => {
  if (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    (value as { kind: string }).kind === 'currentUser' &&
    'path' in value
  ) {
    return value as CurrentUserRef
  }
  return parseCurrentUserRef(value)
}

/**
 * What one value written in a rule or a filter is:
 * - `literal`: it names no `$currentUser` and stands as written;
 * - `reference`: a `$currentUser` reference the engine resolves, as `ref`;
 * - `unresolvable`: it names `$currentUser` but is not a known spelling. A
 *   comparison against it admits no row, under every operator.
 */
export type CurrentUserValueKind =
  | { readonly kind: 'literal' }
  | { readonly kind: 'reference'; readonly ref: CurrentUserRef }
  | { readonly kind: 'unresolvable' }

/**
 * Classify one value: the single recognition every reader of a rule or a
 * filter value shares ({@link namesCurrentUser}), so a value that is a
 * reference on one path is one on every path. A list is not one value:
 * classify its entries. A value classifies as other than `literal` exactly when
 * it names the reader, recognised or not.
 */
export const classifyCurrentUserValue = (value: unknown): CurrentUserValueKind => {
  const ref = normalizeCurrentUserRef(value)
  if (ref !== undefined) return { kind: 'reference', ref }
  return namesCurrentUser(value) ? { kind: 'unresolvable' } : { kind: 'literal' }
}

/**
 * True when a value, or one entry of a list, names `$currentUser` in a spelling
 * the engine does not resolve. A comparison against it admits no row: the
 * whole list, never the list less that entry, which would widen a `neq`.
 */
export const holdsUnresolvableCurrentUser = (value: unknown): boolean =>
  (Array.isArray(value) ? value : [value]).some(
    (entry: unknown) => classifyCurrentUserValue(entry).kind === 'unresolvable'
  )

/** The scalar properties a `$currentUser.<name>` reference can read, each spelled as the engine knows it. */
export const CURRENT_USER_SCALAR_NAMES = ['id', 'email', 'role', 'isUnrestricted'] as const

const SCALAR_NAMES: ReadonlySet<string> = new Set(CURRENT_USER_SCALAR_NAMES)

/** The name of an `auth.attributes` entry, as `$currentUser.attributes.<name>` reads it. */
const ATTRIBUTE_NAME = /^[a-z][a-z0-9_]{0,62}$/

/** `attributes.<name>` as an attribute path, or `undefined` for a name no attribute can hold. */
const parseAttributePath = (suffix: string): CurrentUserPath | undefined => {
  const name = suffix.slice('attributes.'.length)
  return ATTRIBUTE_NAME.test(name) ? { kind: 'attribute', name } : undefined
}

/**
 * Parse the segment AFTER `$currentUser.` into a typed `CurrentUserPath`.
 */
const parseCurrentUserPath = (suffix: string): CurrentUserPath | undefined => {
  if (suffix.length === 0) return undefined
  if (suffix === 'activeAssignment') return { kind: 'activeAssignment' }
  if (SCALAR_NAMES.has(suffix)) {
    return {
      kind: 'scalar',
      name: suffix as 'id' | 'email' | 'role' | 'isUnrestricted',
    }
  }
  if (suffix.startsWith('attributes.')) return parseAttributePath(suffix)
  if (suffix.startsWith('assignments.')) {
    const [tableSlug, role, ...rest] = suffix.slice('assignments.'.length).split('.')
    if (!tableSlug || role === '' || rest.length > 0) return undefined
    return role === undefined
      ? { kind: 'assignment', tableSlug }
      : { kind: 'assignment', tableSlug, role }
  }
  return undefined
}

/** A `$currentUser.<name>` reference that resolves to one value about the reader. */
export type CurrentUserScalarName = (typeof CURRENT_USER_SCALAR_NAMES)[number]

/** The facts about the reader a scalar reference resolves against. */
export type CurrentUserFacts = Pick<
  SessionInfo,
  'userId' | 'role' | 'email' | 'isUnrestricted' | 'attributes'
>

/**
 * The reader's value for one scalar reference: their id, email (`''` when the
 * account has none), role, or whether they are unrestricted.
 */
export const resolveCurrentUserScalar = (
  name: CurrentUserScalarName,
  reader: CurrentUserFacts
): string | boolean => {
  if (name === 'id') return reader.userId
  if (name === 'email') return reader.email ?? ''
  if (name === 'role') return reader.role
  return reader.isUnrestricted === true
}

/**
 * What a single value becomes for one reader:
 * - `literal`: the value names no `$currentUser` reference and stands as written;
 * - `resolved`: it is a scalar reference, and `value` is the reader's own;
 * - `unresolvable`: it names the reader but there is none (an anonymous
 *   request), it names something that is not one value (an assignment list),
 *   or the reader has no such value (no email on record). A comparison against
 *   it can match nothing — never the empty text, which a row can hold.
 */
export type CurrentUserScalarResolution =
  | { readonly kind: 'literal' }
  | { readonly kind: 'resolved'; readonly value: string | boolean }
  | { readonly kind: 'unresolvable' }

/** An account value as a comparison reads it: set, or a value the reader does not hold. */
const attributeResolution = (value: unknown): CurrentUserScalarResolution => {
  if (typeof value === 'boolean') return { kind: 'resolved', value }
  if (typeof value === 'number') return { kind: 'resolved', value: String(value) }
  return typeof value === 'string' && value !== ''
    ? { kind: 'resolved', value }
    : { kind: 'unresolvable' }
}

/** Resolve one value that may be a `$currentUser.<scalar>` reference, for one reader. */
export const resolveCurrentUserScalarValue = (
  value: unknown,
  reader: CurrentUserFacts | undefined
): CurrentUserScalarResolution => {
  const classified = classifyCurrentUserValue(value)
  if (classified.kind !== 'reference') return classified
  const { ref } = classified
  if (reader === undefined) return { kind: 'unresolvable' }
  // An account value: the reader's own, and a value she does not hold grants nothing.
  if (ref.path.kind === 'attribute') return attributeResolution(reader.attributes?.[ref.path.name])
  if (ref.path.kind !== 'scalar') return { kind: 'unresolvable' }
  const resolved = resolveCurrentUserScalar(ref.path.name, reader)
  return resolved === '' ? { kind: 'unresolvable' } : { kind: 'resolved', value: resolved }
}

/**
 * A list resolved entry by entry: the ONE list resolution every reader of a
 * rule or a filter shares (row rules, views, page filters, form choice filters
 * and pins). A literal entry stands as written; a reference becomes what
 * `resolveReference` answers for it (a list of values, such as the ids of an
 * `.assignments.<table>` entry, is spread in); and an entry that does not
 * resolve, or that names `$currentUser` in a spelling the engine does not know,
 * leaves the whole list `undefined`, never applied in part, which would widen
 * a `notIn` or a `neq`.
 *
 * @param resolveReference - The reader's value for one reference at `index`,
 *   or `undefined` when the reader has none (no reader, no such value)
 */
export const resolveCurrentUserList = (
  list: readonly unknown[],
  resolveReference: (ref: CurrentUserRef, index: number) => unknown
): readonly unknown[] | undefined => {
  const entries = list.map((entry: unknown, index) => {
    const classified = classifyCurrentUserValue(entry)
    if (classified.kind === 'literal') return { value: entry }
    if (classified.kind === 'unresolvable') return undefined
    const value = resolveReference(classified.ref, index)
    return value === undefined ? undefined : { value }
  })
  if (entries.some((entry) => entry === undefined)) return undefined
  return entries.flatMap((entry) => {
    const value = entry?.value
    return Array.isArray(value) ? (value as readonly unknown[]) : [value]
  })
}

/** What a comparison operand becomes for one reader — a single value or a list of them. */
export type CurrentUserOperandResolution =
  | { readonly kind: 'literal' }
  | { readonly kind: 'resolved'; readonly value: unknown }
  | { readonly kind: 'unresolvable' }

/**
 * Resolve one comparison operand for one reader: a single value as
 * {@link resolveCurrentUserScalarValue} does, or a list (`in`, `notIn`) entry by
 * entry. A list naming the reader anywhere it cannot be resolved is
 * `unresolvable` as a whole — dropping the entry would widen a `notIn`.
 */
export const resolveCurrentUserOperand = (
  operand: unknown,
  reader: CurrentUserFacts | undefined
): CurrentUserOperandResolution => {
  if (!Array.isArray(operand)) return resolveCurrentUserScalarValue(operand, reader)
  if (!valueNamesCurrentUser(operand)) return { kind: 'literal' }
  const resolved = resolveCurrentUserList(operand, (ref) => {
    const scalar = resolveCurrentUserScalarValue(ref, reader)
    return scalar.kind === 'resolved' ? scalar.value : undefined
  })
  return resolved === undefined ? { kind: 'unresolvable' } : { kind: 'resolved', value: resolved }
}

/** Every `$currentUser.<scalar>` written inside a longer text. */
const SCALAR_TOKEN_IN_TEXT = /\$currentUser\.(id|email|role|isUnrestricted)(?![\w.])/g

/**
 * Whether `offset` in `text` falls inside a JSON string literal: after an odd
 * number of double quotes, a quote escaped by a backslash not counting.
 */
const isInsideJsonString = (text: string, offset: number): boolean =>
  [...text.slice(0, offset)].reduce<{ readonly inString: boolean; readonly escaped: boolean }>(
    (state, char) => {
      if (state.escaped) return { inString: state.inString, escaped: false }
      if (char === '\\' && state.inString) return { inString: true, escaped: true }
      if (char === '"') return { inString: !state.inString, escaped: false }
      return state
    },
    { inString: false, escaped: false }
  ).inString

/** A value as written where it lands: escaped as JSON inside a JSON string, as it is elsewhere. */
const valueAt = (value: string, text: string, offset: number): string =>
  isInsideJsonString(text, offset) ? JSON.stringify(value).slice(1, -1) : value

/**
 * The text with every `$currentUser.<scalar>` occurrence replaced by the
 * reader's value, wherever it sits in the text (a `field:value` shorthand, a
 * JSON filter). Inside a JSON string the value is escaped as JSON, so a quote
 * or a backslash in it cannot end the string early. `undefined` when the text names the reader and cannot be
 * resolved: there is no reader, it names a reference that is not one value, or
 * the reader has no such value.
 * A text naming no reference comes back as written.
 */
export const substituteCurrentUserScalars = (
  text: string,
  reader: CurrentUserFacts | undefined
): string | undefined => {
  if (!namesCurrentUser(text)) return text
  if (reader === undefined) return undefined
  const values = [...text.matchAll(SCALAR_TOKEN_IN_TEXT)].map((match) =>
    String(resolveCurrentUserScalar(match[1] as CurrentUserScalarName, reader))
  )
  if (values.includes('')) return undefined
  const substituted = text.replace(
    SCALAR_TOKEN_IN_TEXT,
    (_match, name: string, offset: number, whole: string) =>
      valueAt(
        String(resolveCurrentUserScalar(name as CurrentUserScalarName, reader)),
        whole,
        offset
      )
  )
  return namesCurrentUser(substituted) ? undefined : substituted
}
