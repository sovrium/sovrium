/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When a file address that asks for no sign-in stops working: the organisation
 * its file belongs to has closed. A signed link is its own proof, and a file of
 * a public bucket asks for none, so nothing else ends either. A file of no
 * organisation, and one kept with a record every organisation shares, are never
 * concerned.
 *
 * An app serving no organisations asks nothing, and costs no statement.
 */

import { Effect } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import type { App } from '@/domain/models/app'

/**
 * Whether a public bucket still serves the file at `key`: not once it is
 * deleted, to anybody, since a copy kept in memory outlives its row and no
 * store serves a key without one; nor once its organisation has closed, but to
 * staff, who still read it and are served what the console draws.
 */
export const publicFileServed = Effect.fn('storage.public-file-served')(function* (
  app: App,
  key: string
) {
  if (!servesOrganizations(app)) return true
  const standing = yield* (yield* OrganizationLifecycleRepository).standingOfFile(key)
  if (standing === 'closed') return (yield* OrganizationBoundary).kind === 'staff'
  return standing === 'recorded'
})

/**
 * Whether the file at `key` is no longer served by a link. Staff still read a
 * closed organisation, so nothing is asked for them; a deleted file is refused
 * by the store, which a link always reads.
 */
export const downloadLinkEnded = Effect.fn('storage.download-link-ended')(function* (
  app: App,
  key: string
) {
  if (!servesOrganizations(app)) return false
  if ((yield* OrganizationBoundary).kind === 'staff') return false
  return (yield* (yield* OrganizationLifecycleRepository).standingOfFile(key)) === 'closed'
})

/**
 * Whether a link to upload a file into `organizationId` has ended: nobody adds
 * to a closed organisation, staff included. A link of no organisation goes on.
 */
export const uploadLinkEnded = Effect.fn('storage.upload-link-ended')(function* (
  app: App,
  organizationId: string | undefined
) {
  if (organizationId === undefined || !servesOrganizations(app)) return false
  return yield* (yield* OrganizationLifecycleRepository).isClosed({ organizationId })
})
