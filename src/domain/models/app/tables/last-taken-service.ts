/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an app's database last took, which a change is compared with beside the
 * config as it stands: several changes may be written between two starts.
 *
 * The database says it itself when it can be read. When it cannot, the versions
 * of the app's file the project saved answer in its place: it took one of them,
 * and nothing says which, so each one counts, for what the change takes from it
 * alone ({@link takesFromVersion}).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { pairDetails, pairKinds } from './identity-pairing-service'
import type { App } from '@/domain/models/app/app'

/** What the database last took, or what is known in its place. */
export type LastTakenTables =
  /** No app has started on it yet. */
  | { readonly kind: 'none' }
  /**
   * Its tables, decoded. `mark` is the last time it took any: while it is the
   * same, the database let nothing go.
   */
  | {
      readonly kind: 'read'
      readonly tables: NonNullable<App['tables']>
      readonly mark?: string | undefined
    }
  /** It could not be read: the config of each saved version, as parsed, newest first. */
  | { readonly kind: 'unread'; readonly versions: readonly unknown[] }

/** Every `tables[]` entry of a parsed config, or an empty list. */
export const tablesOfConfig = (
  parsed: unknown
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  if (!isRecord(parsed)) return []
  const { tables } = parsed
  return Array.isArray(tables) ? tables.filter((table) => isRecord(table)) : []
}

const fieldsOf = (table: Readonly<Record<string, unknown>>) =>
  Array.isArray(table['fields']) ? table['fields'].filter((field) => isRecord(field)) : []

/**
 * Whether the candidate takes the number or the name of a detail, or of a kind of
 * thing, that `version` holds and the current config no longer has: a database
 * that last took `version` would go on with it. Asked of parsed configs, `$ref`
 * resolved.
 */
export const takesFromVersion = (
  version: unknown,
  currentParsed: unknown,
  candidateParsed: unknown
): boolean => {
  const kinds = tablesOfConfig(version)
  const now = pairKinds(kinds, tablesOfConfig(currentParsed))
  return [...pairKinds(kinds, tablesOfConfig(candidateParsed))].some(([kind, next]) => {
    const kept = now.get(kind)
    if (kept === undefined) return true
    const details = pairDetails(fieldsOf(kind), fieldsOf(kept))
    return [...pairDetails(fieldsOf(kind), fieldsOf(next)).keys()].some(
      (detail) => !details.has(detail)
    )
  })
}
