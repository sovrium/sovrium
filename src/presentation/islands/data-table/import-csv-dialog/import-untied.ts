/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ImportNote, ImportNoteReason } from '@/domain/models/api/tables/record-import'

/** The names of one link that tie their rows to nothing, for one reason. */
export interface UntiedNames {
  readonly field: string
  readonly reason: ImportNoteReason
  readonly names: readonly string[]
  readonly missing: readonly string[]
}

/** The notes about one name of a cell: it ties to nothing, so it is not sent. */
export const UNTIED: ReadonlySet<ImportNoteReason> = new Set([
  'several',
  'not-allowed',
  'missing-field',
  'not-tied',
])

/** The names the server tied to nothing, each once, by link and by reason. */
export const untiedNamesOf = (notes: readonly ImportNote[]): readonly UntiedNames[] =>
  [
    ...Map.groupBy(
      notes.filter(({ reason }) => UNTIED.has(reason)),
      ({ field, reason, missing }) => `${field} ${reason} ${missing?.join(' ') ?? ''}`
    ).values(),
  ].map((same) => ({
    field: same[0]?.field ?? '',
    reason: same[0]?.reason ?? 'not-tied',
    names: [...new Set(same.map(({ value }) => value ?? ''))],
    missing: same[0]?.missing ?? [],
  }))
