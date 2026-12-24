/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who may read a table's comments and who may post in them: the comments API's
 * own rule, as pure functions of the caller's resolved roles, so the API's
 * gates and every page surface that offers a comment box ask the SAME rule.
 *
 * The roles are the caller's effective roles on the table — her account role,
 * her `group:<name>` memberships and, on a table with row-level rules, her
 * assignment roles (`effectiveRolesOnTable`). A signed-out visitor in an app
 * with `auth` is judged as the visitor role, and only on a table that opens
 * its thread to guests ({@link guestCommentPostOpens}).
 *
 * What these functions do not see is per RECORD: a share of the record, and
 * the record's own row-level read rule. The API asks those on the request; a
 * page judges the table.
 */

import { isOpenToEveryone, toPermissionValue } from '@/domain/models/app/auth/permission-evaluation'
import {
  hasCommentPermissionForRoles,
  hasReadCommentsPermissionForRoles,
  hasReadPermissionForRoles,
  resolveInheritedPermissions,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { requiresAuthenticationForComment } from './comment-moderation-policy'
import { declaresCommentReaders } from './comment-readers-service'
import type { CommentModerationConfig } from './comment-moderation-policy'
import type { TableGateScope } from '@/domain/models/app/auth/permission-inheritance-service'
import type { TablePermissions } from '@/domain/models/app/tables/permissions'

/** The part of a table the comment rule reads. */
export type CommentedTable = Readonly<{
  name: string
  permissions?: TablePermissions
  comments?: unknown
  rowLevelPermissions?: unknown
}>

type Gated = Parameters<typeof hasCommentPermissionForRoles>[0]

/**
 * `permissions.readComments` admits these roles: the comments API's read gate
 * on the thread. Left out, every reader of the record reads its comments.
 */
export const admitsCommentRead = (
  table: CommentedTable,
  roles: readonly string[],
  scope: TableGateScope | undefined
): boolean =>
  !declaresCommentReaders(table as Gated, scope) ||
  hasReadCommentsPermissionForRoles(table as Gated, roles, scope)

/** The table grants these roles a post: they read it, and its `comment` admits them. */
export const admitsCommentPost = (
  table: CommentedTable,
  roles: readonly string[],
  scope: TableGateScope | undefined
): boolean =>
  hasReadPermissionForRoles(table as Gated, roles, scope) &&
  hasCommentPermissionForRoles(table as Gated, roles, scope)

/** The table's moderation settings, read where the comments API reads them. */
export const commentModerationOf = (table: CommentedTable): CommentModerationConfig =>
  (table.comments ?? {}) as CommentModerationConfig

/** Whether a signed-out post is refused by the moderation setting (`auth-required`). */
export const refusesSignedOutPost = (table: CommentedTable): boolean =>
  requiresAuthenticationForComment(commentModerationOf(table))

/**
 * One of the table's effective grants (`inherit` and `override` applied) is
 * `all`, the one rung that opens a table to a signed-out visitor. A table whose
 * inheritance does not resolve is closed, and so is a grant its rules leave out.
 */
export const grantOpensToEveryone = (
  table: CommentedTable,
  tables: readonly CommentedTable[],
  operation: 'read' | 'create' | 'comment'
): boolean => {
  const resolved = resolveInheritedPermissions(table, tables)
  if (table.permissions !== undefined && resolved === undefined) return false
  const grant = (resolved as Readonly<Record<string, unknown>> | undefined)?.[operation]
  return isOpenToEveryone(toPermissionValue(grant as never))
}

/** Whether the table takes comments from signed-out visitors (`comments.guestComments`). */
export const takesGuestComments = (table: CommentedTable): boolean =>
  (table.comments as { readonly guestComments?: unknown } | undefined)?.guestComments === true

/**
 * Whether a signed-out visitor in an app with `auth` is let through to the
 * thread at all: guest comments on, and the table's effective `read` open to
 * everyone; to post, its effective `comment` too.
 */
export const guestThreadOpens = (
  table: CommentedTable,
  tables: readonly CommentedTable[],
  method: 'read' | 'post'
): boolean =>
  takesGuestComments(table) &&
  grantOpensToEveryone(table, tables, 'read') &&
  (method === 'read' || grantOpensToEveryone(table, tables, 'comment'))

/** Who asks: her effective roles on the table, and how she is signed in. */
export interface CommentCaller {
  readonly roles: readonly string[]
  /**
   * `signed-in` for an account; `visitor` for a signed-out caller of an app
   * with `auth`, let through only by guest comments; `open-app` for anyone on
   * an app with no `auth`, who is judged as the `guest` role and is not
   * authenticated.
   */
  readonly kind: 'signed-in' | 'visitor' | 'open-app'
}

/** What a caller may do with a table's comments. */
export interface CommentRights {
  readonly canReadComments: boolean
  /** Never without `canReadComments`: no post in a thread she may not read. */
  readonly canComment: boolean
}

/** The scope a rule reads: the app (or its tables) as gate scope, and its tables as a list. */
export interface TablesScope {
  readonly gate: TableGateScope | undefined
  readonly tables: readonly CommentedTable[]
}

/**
 * The comments API's answer to a post from this caller on any readable
 * record of the table: the guest carve-out, the read and `comment` grants, the
 * moderation setting's refusal of an unauthenticated post, then the comment
 * readers (`readComments`).
 */
export const mayPostComment = (
  table: CommentedTable,
  scope: TablesScope,
  caller: CommentCaller
): boolean => {
  if (caller.kind === 'visitor' && !guestThreadOpens(table, scope.tables, 'post')) return false
  if (!admitsCommentPost(table, caller.roles, scope.gate)) return false
  if (caller.kind !== 'signed-in' && refusesSignedOutPost(table)) return false
  return admitsCommentRead(table, caller.roles, scope.gate)
}

/**
 * A caller's comment rights on the table. The read half is the comment
 * readers' answer; the write half is the API's post rule, and needs it.
 */
export const commentRightsFor = (
  table: CommentedTable,
  scope: TablesScope,
  caller: CommentCaller
): CommentRights => {
  const canReadComments = admitsCommentRead(table, caller.roles, scope.gate)
  return { canReadComments, canComment: canReadComments && mayPostComment(table, scope, caller) }
}

/**
 * Whether a page draws the guest form (a name and an email beside the comment):
 * on a table that takes guest comments, to a reader whose post would be taken.
 * A signed-in reader is drawn it, filled in with her account, only where
 * `comment` is open to everyone; elsewhere she writes in the thread's own box.
 */
export const drawsGuestForm = (
  table: CommentedTable,
  tables: readonly CommentedTable[],
  reader: { readonly signedIn: boolean; readonly canComment: boolean }
): boolean =>
  reader.canComment &&
  takesGuestComments(table) &&
  (!reader.signedIn || grantOpensToEveryone(table, tables, 'comment'))
