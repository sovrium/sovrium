/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { OpeningStanding } from '@/domain/models/app/auth/organization-opening-service'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'

/** Who opens one of the two organisation pages, and what the page asks about her. */
export interface OrganizationPagesAsk {
  readonly userId: string
  readonly signInMethod?: string | undefined
  /** An organisation said to be closed: named only to somebody who belonged to it. */
  readonly closed?: string | undefined
  /** Whether she may open one is read: `when-none`, only if the closed one was her last. */
  readonly opening: 'never' | 'when-none' | 'always'
}

/** What the two organisation pages know of her, as it is now. */
export interface OrganizationPagesAnswer {
  /** The open organisations she belongs to, by name. */
  readonly memberships: ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly role: OrganizationRole
  }>
  /** The name of the closed one asked about, when it was hers. */
  readonly closedName?: string | undefined
  /** Whether she may open one, when it was asked. */
  readonly opening?: OpeningStanding | undefined
}

/**
 * Her organisations, read for a page that sends her to choose or open one, or
 * for one of those two pages: never for a person who works in one and reads the
 * app. Rejects when they cannot be read, since an empty list would tell her she
 * belongs to none.
 */
export type ReadOrganizationPages = (ask: OrganizationPagesAsk) => Promise<OrganizationPagesAnswer>
