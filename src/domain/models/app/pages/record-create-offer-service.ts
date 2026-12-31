/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a page offers its reader a control that creates a record in a table:
 * a New button, an Import, a sheet opened with no record. Asked by the page
 * renderer and by a press of one of the page's buttons.
 */

import {
  anonymousGrant,
  servesMountedOperator,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import { isTableOfCustomers } from '@/domain/models/app/auth/console-table-view-service'
import { toGroupReference } from '@/domain/models/app/auth/groups/group-reference'
import { hasCreatePermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import type { CallerCapability } from './components/visibility'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** The facts a create offer reads about the request. */
export interface RecordCreateOffer {
  readonly session: SessionInfo | undefined
  readonly app: App
  /** The caller's powers on a mount; absent everywhere else. */
  readonly granted?: ReadonlySet<CallerCapability>
}

/**
 * The caller's account role first, then a `group:<name>` entry per membership —
 * the shape the records API's `*ForRoles` write evaluators read, so an
 * affordance follows their rules exactly: a viewer is offered no write a group
 * grant would give her, because the API refuses it.
 */
export const writeGateRoles = (session: SessionInfo | undefined): readonly string[] => [
  session?.role ?? '',
  ...(session?.groups ?? []).map(toGroupReference),
]

/** Whether the caller may create in `tableName`, the way the records API will judge it. */
export const mayCreate = (tableName: string, offer: RecordCreateOffer): boolean => {
  const { app, granted, session } = offer
  if (granted !== undefined && !granted.has('edit-operations')) return false
  // Records of the app's customers are opened by their own people.
  if (isTableOfCustomers(app.tables, tableName)) return false
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  // No `auth`: the operator of a mounted console creates, and a visitor only
  // where the table opens `create` to everyone.
  if (servesMountedOperator(app)) return true
  if (servesNoAuthVisitor(app)) return anonymousGrant(table, 'create', app)
  if (session === undefined) return false
  return hasCreatePermissionForRoles(table, writeGateRoles(session), app)
}
