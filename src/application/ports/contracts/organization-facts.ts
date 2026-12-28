/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { App } from '@/domain/models/app'
import type { OrganizationApiKeys } from '@/domain/models/app/auth/organization-api-keys-service'
import type { OrganizationPeople } from '@/domain/models/app/auth/organization-people-service'
import type { OrganizationSettings } from '@/domain/models/app/auth/organization-settings-service'
import type { OwnOrganizations } from '@/domain/models/app/auth/organizations-service'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** What the organisation blocks of a page are drawn from, by the block that asks. */
export interface OrganizationFacts {
  /** Every organisation of the reader's, for the one she changes it with. */
  readonly own: OwnOrganizations
  /** The people of the one she works in. */
  readonly people: OrganizationPeople
  /** Its name and how many belong to it, for one of its owners. */
  readonly settings: OrganizationSettings
  /** The keys that work in it: every one for an owner, her own for a member. */
  readonly apiKeys: OrganizationApiKeys
}

/**
 * The reader a page render asks for one of them, once per request each, as the
 * person the page is drawn for. `undefined` for a person there is nothing to
 * say to: a visitor, a guest, somebody who belongs to none, a member asking for
 * what is an owner's, and everybody in an app that serves no organisations.
 */
export type ReadOrganizationFacts = <K extends keyof OrganizationFacts>(
  what: K,
  app: App,
  session: SessionInfo | undefined
) => Promise<OrganizationFacts[K] | undefined>
