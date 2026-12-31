/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import { readAddress } from '../runtime/island-read'
import { usePlannedQuery } from '../runtime/planned-query'
import { ORGANIZATIONS_ADDRESS, refusedRead, type Standing } from './organization-block'
import type {
  OrganizationApiKey,
  OrganizationApiKeys,
} from '@/domain/models/app/auth/organization-api-keys-service'

/** Where the keys of an organisation are read, which names what making or ending one changed. */
export const apiKeysAddressOf = (organization: string): string =>
  `${ORGANIZATIONS_ADDRESS}/${organization}/api-keys`

/** The keys as they are now: every one for an owner, her own for a member. */
export const askKeys = async (
  drawn: OrganizationApiKeys,
  owner: boolean,
  signal: AbortSignal
): Promise<OrganizationApiKeys> => {
  const address = apiKeysAddressOf(drawn.organization.id)
  const response = await readAddress(owner ? address : `${address}?holder=me`, { signal })
  // An owner made a member meanwhile reads her own.
  if (response.status === 404 && owner) return askKeys(drawn, false, signal)
  if (!response.ok) throw refusedRead(address, response)
  const { apiKeys } = (await response.json()) as { readonly apiKeys: readonly OrganizationApiKey[] }
  return { ...drawn, owner, apiKeys, readAt: new Date().toISOString() }
}

/** The keys, from those the page was drawn with. Nothing is asked before one is made or ended. */
export function useApiKeys(drawn: OrganizationApiKeys) {
  const address = apiKeysAddressOf(drawn.organization.id)
  const [at] = useState(() => Date.now())
  const { data: keys = drawn, refetch } = usePlannedQuery({
    // The question of this draw of the page: another draw starts from its own keys.
    queryKey: [address, at] as const,
    queryFn: ({ signal }) => askKeys(drawn, drawn.owner, signal),
    initialData: drawn,
    gcTime: 0,
    meta: { reads: [address], class: 'derived' },
  })
  /** Read the keys again, and say what the reader is now. */
  const reread = useCallback(async (): Promise<Standing> => {
    const { data, error } = await refetch()
    if ((error?.cause as { readonly status?: unknown } | undefined)?.status === 404) return 'gone'
    if (error !== null) return 'unknown'
    return data?.owner === true ? 'owner' : 'member'
  }, [refetch])
  return { keys, reread }
}
