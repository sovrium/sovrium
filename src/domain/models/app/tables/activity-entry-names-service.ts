/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The names an activity entry holds, and which of them an answer lists. Pure.
 *
 * An entry names each detail by the name it had the day it was written. An
 * answer lists the details the app has: on a side of a change, a detail the
 * table declares or a column the engine keeps on every record; beside the
 * sides, what the engine itself writes there ({@link ACTIVITY_ENTRY_KEYS}).
 * The types of what each writer passes are made from that list, so a writer
 * with something new to say adds its name here first.
 */

import { AUTHORSHIP_TABLE_COLUMNS, INTRINSIC_TABLE_COLUMNS } from './system-fields'

type ValueMap = Readonly<Record<string, unknown>>

/** The two sides of a change: each a map of details to values. */
const SIDE_KEYS = ['before', 'after'] as const

/** What a write made through another surface says of itself: a version restored, a form edited, a booking's link. */
const SURFACE_KEYS = ['restoredFrom', 'form', 'submission', 'question', 'booking'] as const

/** What the entry of a share says: with whom, how, until when. */
const SHARE_KEYS = ['recipient', 'recipientKind', 'level', 'expiresAt'] as const

/** Every name the engine writes at the root of an entry's change set. */
export const ACTIVITY_ENTRY_KEYS = [
  ...SIDE_KEYS,
  'acceptedProposals',
  ...SURFACE_KEYS,
  ...SHARE_KEYS,
] as const

type ActivityEntryKey = (typeof ACTIVITY_ENTRY_KEYS)[number]

/** The surface a write is recorded as made through, beside its values. */
export type AuditContext = { readonly [K in (typeof SURFACE_KEYS)[number]]?: string }

/** The change set of a share's entry. */
export type ShareEntryChanges = { readonly [K in (typeof SHARE_KEYS)[number]]?: unknown }

/** The change set of a record write's entry. */
export type RecordEntryChanges = {
  readonly [K in (typeof SIDE_KEYS)[number]]?: Record<string, unknown>
} & {
  readonly [K in 'acceptedProposals' | (typeof SURFACE_KEYS)[number]]?: unknown
}

const ENTRY_KEYS: ReadonlySet<string> = new Set<ActivityEntryKey>(ACTIVITY_ENTRY_KEYS)
const SIDES: ReadonlySet<string> = new Set(SIDE_KEYS)
const ENGINE_COLUMNS: ReadonlySet<string> = new Set([
  ...INTRINSIC_TABLE_COLUMNS,
  ...AUTHORSHIP_TABLE_COLUMNS,
])

const isValueMap = (value: unknown): value is ValueMap =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A stored change set with the names the app has: each side holds the details
 * `table` declares and the engine's columns; the root holds what the engine
 * writes there and, for an entry kept as a diff per detail
 * (`{ status: { old, new } }`), those same names. The list of accepted
 * proposals names details, so it holds the declared ones, and goes when none
 * is left. A side that is no map of values is kept as it came.
 */
export const withNamesTheAppHas = (
  table: { readonly fields: ReadonlyArray<{ readonly name: string }> } | undefined,
  changes: ValueMap
): ValueMap => {
  const declared = new Set((table?.fields ?? []).map((field) => field.name))
  const has = (name: string): boolean => declared.has(name) || ENGINE_COLUMNS.has(name)
  return Object.fromEntries(
    Object.entries(changes).flatMap(([key, value]): ReadonlyArray<readonly [string, unknown]> => {
      if (!ENTRY_KEYS.has(key)) return has(key) ? [[key, value]] : []
      if (SIDES.has(key) && isValueMap(value)) {
        return [[key, Object.fromEntries(Object.entries(value).filter(([name]) => has(name)))]]
      }
      if (key === 'acceptedProposals' && Array.isArray(value)) {
        const names = value.filter((name) => declared.has(name))
        return names.length === 0 ? [] : [[key, names]]
      }
      return [[key, value]]
    })
  )
}
