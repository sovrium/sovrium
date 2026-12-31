/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

/** A program's request to sign in, as the person deciding it reads it. */
export interface DeviceRequest {
  /** The code as the program shows it, however she typed it. */
  readonly userCode: string
  /** Whether somebody has approved or denied it already. */
  readonly answered: boolean
  /** Whether an answer sends the browser back to the program, which listens for it. */
  readonly returns: boolean
  /** The machine it named; `undefined` when it named none. */
  readonly deviceName: string | undefined
  /** The name it asked for its key. */
  readonly keyName: string | undefined
  /** The limits it asked for; `undefined` when it asked for none. */
  readonly limits: ApiKeyScopeAnswer | undefined
  readonly requestedAt: Date | undefined
}

/**
 * What the page approving a sign-in needs of the sign-in library, injected by
 * the composition root the way `OrganizationInvitationEngine` is.
 */
export interface DeviceRequestEngine {
  /**
   * The request `userCode` names, now hers to answer: the first person to open
   * one takes it, as its lookup by the API does, and nothing is decided by it.
   * `undefined` for a code nobody was given, one that was used, one past its
   * time and one somebody else opened, which nothing tells apart. Without
   * `mayTake`, only a request that is hers already is found.
   */
  readonly open: (input: {
    readonly userCode: string
    readonly userId: string
    readonly mayTake: boolean
  }) => Promise<DeviceRequest | undefined>
}
