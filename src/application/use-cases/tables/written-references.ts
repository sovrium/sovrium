/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a write names that its own transaction confirms and holds until it
 * commits (`HeldReference`): the accounts of its lists of people, and the
 * stored files of its attachment fields. A write naming none confirms nothing.
 */

import { referencesInCell } from '@/domain/models/app/buckets/attachment-reference-service'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { namedAccounts } from './link-target-check'
import type { HeldReference } from '@/application/ports/repositories/tables/record-write-references'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/** The stored files each attachment field names across the written `rows`, each key once. */
const namedFiles = (
  app: App | undefined,
  tableName: string,
  rows: readonly Row[]
): readonly HeldReference[] =>
  (findTableByName(app?.tables, tableName)?.fields ?? [])
    .filter(({ type }) => isAttachmentFieldType(type))
    .flatMap(({ name: field }) => {
      const ids = [
        ...new Set(
          rows.flatMap((row) => (Object.hasOwn(row, field) ? referencesInCell(row[field]) : []))
        ),
      ]
      return ids.length === 0 ? [] : [{ names: 'file' as const, field, ids }]
    })

/**
 * Everything the written `rows` name, by field. `accounts` leaves the files
 * out: a seed may name a file the operator puts in place on his own.
 */
export const namedReferences = (
  app: App | undefined,
  tableName: string,
  rows: readonly Row[],
  which: 'all' | 'accounts' = 'all'
): readonly HeldReference[] => [
  ...namedAccounts(app, tableName, rows),
  ...(which === 'all' ? namedFiles(app, tableName, rows) : []),
]
