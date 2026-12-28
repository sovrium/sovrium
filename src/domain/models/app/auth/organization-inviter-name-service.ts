/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withoutDisplayControls } from '@/domain/models/app/display-name-service'

/**
 * The name an invitation to a customer organisation says invites, or
 * `undefined` when there is none to say: no account any more, a blank name, or
 * one that is or holds her address, which nobody invited is ever shown.
 */
export const shownInviterName = (
  inviter: { readonly name: string; readonly email: string } | undefined
): string | undefined => {
  if (inviter === undefined) return undefined
  const name = withoutDisplayControls(inviter.name).trim()
  const address = inviter.email.trim().toLowerCase()
  const repeatsAddress = address !== '' && name.toLowerCase().includes(address)
  return name === '' || repeatsAddress ? undefined : name
}
