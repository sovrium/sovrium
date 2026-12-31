/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sessionMayHoldCalendarFeed } from '@/domain/models/app/tables/calendar-feed-service'
import type { OpenImportGateContext } from './open-import-gate'

/**
 * The render-time gate of a `calendarFeed` button: drawn only for a signed-in
 * reader who may hold the table's feed address, the reader the address route
 * mints one for. A visitor and any other reader get no button at all, so
 * nobody is offered a press that answers 404. A mounted console page renders
 * without a session, so there it is never drawn. The gate decides from the
 * config and the session alone: no address is read or made while the page is
 * drawn.
 */

/** The table a node's `calendarFeed` action names, or `undefined` when it holds none. */
export function calendarFeedTable(node: unknown): string | undefined {
  const { action } = (node ?? {}) as { readonly action?: unknown }
  if (typeof action !== 'object' || action === null) return undefined
  const { type, table } = action as { readonly type?: unknown; readonly table?: unknown }
  return type === 'calendarFeed' && typeof table === 'string' ? table : undefined
}

/** Keep every node but a `calendarFeed` button its reader may not use. */
export function isCalendarFeedButtonAdmitted(node: unknown, ctx: OpenImportGateContext): boolean {
  const table = calendarFeedTable(node)
  if (table === undefined) return true
  if (ctx.granted !== undefined) return false
  return sessionMayHoldCalendarFeed(ctx.app, table, ctx.session)
}
