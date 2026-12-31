/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fields of a table its reader reads on some of its records alone: a role
 * an assignment gives her on a record opens them there, where her account role
 * does not. A template filled record by record, once the page is loaded, may
 * hold a part about one: each record answers it with what it shows her.
 */

import {
  admitsRow,
  recordFieldsReadableBy,
  type RowGrants,
  type RowReadAdmission,
} from './row-read-admission-service'
import type { RelatedReader } from './related-field-read-service'
import type { App } from '@/domain/models/app'

/**
 * The fields of `tableName` a role of `reader`'s on an admitted record shows
 * her, less those her own role and groups read on every one.
 */
export const fieldsOpenedByRecordRoles = (
  read: { readonly app: App; readonly tableName: string; readonly reader: RelatedReader },
  rows: { readonly admission: RowReadAdmission; readonly grants: RowGrants }
): readonly string[] => {
  const { app, tableName, reader } = read
  const roles = new Set(
    [...rows.grants].filter(([id]) => admitsRow(rows.admission, id)).flatMap(([, held]) => held)
  )
  if (roles.size === 0) return []
  const own = new Set(recordFieldsReadableBy(app, tableName, reader))
  const opened = [...roles].flatMap((role) =>
    recordFieldsReadableBy(app, tableName, { ...reader, role, signedOut: false })
  )
  return [...new Set(opened)].filter((name) => !own.has(name))
}
