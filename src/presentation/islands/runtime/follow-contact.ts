/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeContactAddress } from '@/domain/kernel/url/contact-address-safety'

/**
 * Hand a mail or a phone address to the reader's own program: the ONE place an
 * island follows a `mailto:` or a `tel:` address, as `follow-address.ts` is for
 * a web address.
 *
 * The address goes through the canonical check such an address takes
 * ({@link toSafeContactAddress}) first: exactly those two schemes, written with
 * safe characters. The page stays where it is, so no tab is opened and the
 * page's navigation is not asked.
 *
 * Asked only of an address the navigation rule built (`destinationOf`), in the
 * browser or on the server: the config writes the scheme, and a record fills
 * one value of the address. A record never chooses a scheme, so no caller
 * hands this an address a record holds whole.
 *
 * Returns `true` when the address was handed over, `false` when it is no such
 * address (or there is no browser to send).
 */
export function followContact(address: string | undefined): boolean {
  const contact = toSafeContactAddress(address)
  if (contact === undefined || typeof window === 'undefined') return false
  window.location.assign(contact)
  return true
}
