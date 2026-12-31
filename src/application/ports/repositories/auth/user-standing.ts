/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An account's standing as `AuthRepository.findUserRole` reads it: its role,
 * its second factor, and its address with whether it was proved.
 */
export interface UserStanding {
  readonly role: string | null
  readonly twoFactorEnabled: boolean | null
  /** The account's address, judged against `auth.allowedEmailDomains`. */
  readonly email?: string | null
  /** Whether it was proved: asked by the list and by a `runAs` account's check. */
  readonly emailVerified?: boolean | null
  /** Whether the account is banned; read with `isBanInForce`, with {@link banExpires}. */
  readonly banned?: boolean | null
  /** When the ban ends, if it has an end date. */
  readonly banExpires?: Date | null
}
