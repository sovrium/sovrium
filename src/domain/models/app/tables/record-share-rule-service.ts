/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who may share a table's records: its `permissions.share`, read as the
 * config declares it and never inherited, so sharing is the operator's
 * opt-in table by table. Kept apart from `record-share-service.ts` because
 * the table permission evaluator reads it, and that service reads the field
 * rules the evaluator sits under.
 */

import {
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  permits,
  type PermissionCaller,
} from '@/domain/models/app/auth/permission-evaluation'
import type { TablePermission } from './permissions'

/** The share rule of a table, as the config declares it. */
export interface ShareRuleTable {
  readonly permissions?: { readonly share?: TablePermission | undefined } | undefined
}

/** Whether the table declares `permissions.share` at all. */
export const declaresShare = (table: ShareRuleTable | undefined): boolean =>
  table?.permissions?.share !== undefined

/**
 * Whether `caller` is in the table's `share` audience. Omitted, nobody is,
 * admins included. Declared, an admin outranks the role list as on every
 * other table operation.
 */
export const sharePermits = (
  table: ShareRuleTable | undefined,
  caller: PermissionCaller
): boolean => {
  const rule = table?.permissions?.share
  if (rule === undefined) return false
  return permits(
    evaluatePermission(rule, caller, {
      whenUndeclared: DENY_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-role-list',
    })
  )
}
