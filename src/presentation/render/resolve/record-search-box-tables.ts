/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { openRecordSearchTables } from '@/domain/models/app/pages/record-search-box-service'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { rewriteComponent } from './component-rewrite'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * The tables a records search box (`scope: records`) may name on the page drawn
 * for this reader, stamped as `_searchTables`: those the grouped search
 * endpoint answers her, by the one predicate both ask
 * (`recordSearchTableOpen`), her access assignments and the table passwords
 * she typed included. The box names no other: a box the stamp never reached
 * draws no group.
 */
export const withRecordSearchTables = (
  component: Component,
  ctx: {
    readonly app: App
    readonly session: SessionInfo | undefined
    readonly unlockedReadPasswords?: ReadonlySet<string> | undefined
  }
): Component => {
  if (component.type !== 'search-input' || component.scope !== 'records') return component
  const reader = callerReaderFromSession(ctx.session, ctx.app)
  const open = openRecordSearchTables(ctx.app, component.tables ?? [], {
    signedIn: reader,
    unlockedReadPasswords: ctx.unlockedReadPasswords,
  })
  return rewriteComponent(component, { _searchTables: open })
}
