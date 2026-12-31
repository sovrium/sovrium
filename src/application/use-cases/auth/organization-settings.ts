/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import { organizationOfPageReader } from './active-organization'
import type { App } from '@/domain/models/app'
import type { OrganizationSettings } from '@/domain/models/app/auth/organization-settings-service'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * What the settings of the organisation a page's reader works in are drawn
 * from: its name, from her membership as stored now, and how many people it
 * has. Nothing of what a download would hold is read.
 *
 * `undefined`, and no statement, for a member, a visitor, a guest, somebody who
 * works in none and an app serving no organisations.
 */
export const organizationSettingsOfPageReader = Effect.fn(
  'auth.organization-settings.of-page-reader'
)(function* (app: App, session: SessionInfo | undefined) {
  // What her session says spares a member the statement; her membership decides.
  if (session?.standing?.kind !== 'one' || session.standing.role !== 'owner') return undefined
  const reader = yield* organizationOfPageReader(app, session)
  if (reader?.role !== 'owner') return undefined
  const settings: OrganizationSettings = {
    organization: { id: reader.id, name: reader.name },
    people: yield* (yield* OrganizationMemberRepository).count(reader.id),
  }
  return settings
})
