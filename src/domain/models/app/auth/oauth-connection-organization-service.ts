/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The organisation a connected client works in: written into every access token
 * of the connection, and read back wherever one is presented.
 */

import { servesOrganizations } from './organizations-service'

/** The access-token claim naming it. */
export const CONNECTION_ORGANIZATION_CLAIM = 'organization'

/** The organisation a token's claims name; `undefined` when they name none. */
export const connectionOrganizationOf = (
  claims: Readonly<Record<string, unknown>>
): string | undefined => {
  const named = claims[CONNECTION_ORGANIZATION_CLAIM]
  return typeof named === 'string' && named !== '' ? named : undefined
}

/**
 * Whether a connection may stand in this app: in one serving organisations it
 * works in one, so a connection made before the app served them stands no more.
 */
export const connectionNamesItsOrganization = (
  app: Parameters<typeof servesOrganizations>[0],
  organizationId: string | undefined
): boolean => organizationId !== undefined || !servesOrganizations(app)
