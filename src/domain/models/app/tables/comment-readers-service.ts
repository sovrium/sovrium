/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who reads the comments on a table's records: `permissions.readComments`,
 * decided by `hasReadCommentsPermissionForRoles` (the permission evaluator).
 *
 * THE one rule every road of a comment asks — the comment routes, the page's
 * comment thread and reply summaries, the live comment feed, and the people a
 * comment may mention or notify. Omitted, it is everyone who may read the
 * record, so a table that declares nothing reads as before. Declared, it is
 * judged exactly as a read grant is (open literals, role lists, `group:<name>`
 * entries, the admin override), and it only ever NARROWS the record's readers:
 * a road asks it after the record's own read gate admitted the caller.
 */

import {
  hasReadCommentsPermissionForRoles,
  hasReadPermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { getEffectivePermissions } from '@/domain/models/app/auth/permission-inheritance-service'
import type { TableGateScope } from '@/domain/models/app/auth/permission-inheritance-service'

type CommentedTable = NonNullable<Parameters<typeof hasReadPermissionForRoles>[0]>

/** The table's resolved `readComments` grant (`inherit` followed), or `undefined` when none. */
export const commentReadersGrantOf = (
  table: CommentedTable | undefined,
  scope?: TableGateScope
): unknown =>
  (getEffectivePermissions(table, scope) as Readonly<{ readComments?: unknown }> | undefined)
    ?.readComments

/** Whether the table narrows who reads its comments at all. */
export const declaresCommentReaders = (
  table: CommentedTable | undefined,
  scope?: TableGateScope
): boolean => commentReadersGrantOf(table, scope) !== undefined

/**
 * Whether a caller reads the comments on the table's records: she reads the
 * table, and the comment readers admit her.
 */
export const readsComments = (
  table: CommentedTable | undefined,
  effectiveRoles: readonly string[],
  scope?: TableGateScope
): boolean =>
  hasReadPermissionForRoles(table, effectiveRoles, scope) &&
  hasReadCommentsPermissionForRoles(table, effectiveRoles, scope)
