/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readAddress } from '../runtime/island-read'
import { usePlannedQuery } from '../runtime/planned-query'
import type { ORGANIZATION_NAMES, ORGANIZATIONS_ADDRESS } from '../organization/organization-block'
import type { OwnOrganizations } from '@/domain/models/app/auth/organizations-service'

/**
 * One question for the page, so all of it names the same organisation: the
 * blocks of an organisation ask it too (`useOrganizationName`), at the same
 * address and read again by the same write. Their types hold these two to
 * theirs; their module would be a request more for every block.
 */
const ADDRESS: typeof ORGANIZATIONS_ADDRESS = '/api/organizations'
const NAMES: typeof ORGANIZATION_NAMES = 'organization-names'

/** Her organisations, as the server names them now; a refusal carries the wait a busy server names. */
export const askOwnOrganizations = async (signal: AbortSignal): Promise<OwnOrganizations> => {
  const response = await readAddress(ADDRESS, { signal })
  if (response.ok) return (await response.json()) as OwnOrganizations
  const { status, headers } = response
  throw new Error(`${ADDRESS}: ${status}`, {
    cause: { status, retryAfter: headers.get('retry-after') },
  })
}

/**
 * Its reader's organisations: those the page was drawn with (`drawn`), then
 * those the server answers each time a menu opens (`opened`), or once the page is
 * told they changed: she renamed one, or went back to one from a form. Nothing is
 * asked before. An answer that fails keeps what is shown.
 */
export function useOwnOrganizations(drawn: OwnOrganizations, opened: boolean) {
  const { data, refetch } = usePlannedQuery<OwnOrganizations>({
    queryKey: [ADDRESS] as const,
    queryFn: ({ signal }) => askOwnOrganizations(signal),
    // Closed, it reads again only once told that the names it last read have changed.
    enabled: ({ state }) => opened || state.isInvalidated,
    staleTime: 0,
    // No write of a record changes it, a rename does; a menu that opens asks again.
    meta: { reads: [NAMES], class: 'derived' },
  })
  return { own: data ?? drawn, reread: refetch }
}
