/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

/** One key working in an organisation, as its list answers it: never the key, nor a part of it. */
export interface OrganizationApiKey {
  readonly id: string
  readonly name: string | null
  /** Address of the person it acts as; empty for an account without one. */
  readonly holder: string
  readonly holderName: string | null
  readonly scope: ApiKeyScopeAnswer
  readonly createdAt: string
  readonly lastUsedAt: string | null
}

/** What the keys of an organisation are drawn from, for one of its people. */
export interface OrganizationApiKeys {
  readonly organization: { readonly id: string; readonly name: string }
  /** Whether she owns it: she then reads every key, and a member hers alone. */
  readonly owner: boolean
  /** Her own address, which tells her keys from the others. */
  readonly reader: string
  /** Newest first. */
  readonly apiKeys: readonly OrganizationApiKey[]
  /** When they were read: how long ago a key was used is counted to it. */
  readonly readAt: string
}

/** The most characters the name of a key may have, as the address that makes one takes it. */
export const API_KEY_NAME_MAX = 32

/** Whether a key is the reader's own. */
export const isKeyOf = ({ holder }: Pick<OrganizationApiKey, 'holder'>, reader: string): boolean =>
  holder !== '' && holder === reader

/** Who holds a key: the name on her account, or her address when it has none. */
export const holderOf = ({
  holder,
  holderName,
}: Pick<OrganizationApiKey, 'holder' | 'holderName'>): string => holderName?.trim() || holder

const DAY = 86_400_000

/** How many calendar days, in UTC, lie between two instants; none when the first is not before. */
export const daysBetween = (from: string, to: string): number =>
  Math.max(0, Math.floor(Date.parse(to) / DAY) - Math.floor(Date.parse(from) / DAY))
