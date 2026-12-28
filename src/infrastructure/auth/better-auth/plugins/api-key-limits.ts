/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The limits of a presented API key, held at its authentication.
 */

import { APIError } from 'better-auth/api'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

/** The application's word on a key's limits: at its creation, and each time it is presented. */
export type KeyLimitPolicies = Pick<AuthHookPolicies, 'judgeKeyLimits' | 'keyLimitsStand'>

/** The refusal of a key whose row is gone: as a revoked key, 401. */
export const keyGone = (): APIError => new APIError('UNAUTHORIZED', { message: 'Invalid API key' })

/** Whether a scope names something that can end before the key does. */
const namesWhatMayEnd = ({ organization, records }: ApiKeyScopeAnswer): boolean =>
  organization !== undefined || records !== undefined

/**
 * Hold a key to what is left of what its limits name: its owner has left the
 * organisation it works in, or every record it names is deleted for good, and
 * it is refused as a revoked key. Its session works in the key's organisation,
 * whichever its owner works in now. A key with neither limit is asked nothing,
 * so it costs no statement.
 */
export const holdToLimits = async (
  session: object | undefined,
  policies: Pick<KeyLimitPolicies, 'keyLimitsStand'> | undefined
): Promise<void> => {
  const { userId, apiKeyScope: scope } = (session ?? {}) as {
    readonly userId?: unknown
    readonly apiKeyScope?: ApiKeyScopeAnswer
  }
  if (scope === undefined || !namesWhatMayEnd(scope)) return
  if (typeof userId !== 'string') throw keyGone()
  if ((await policies?.keyLimitsStand({ ownerId: userId, scope })) !== true) throw keyGone()
  if (scope.organization !== undefined) {
    Object.assign(session ?? {}, { activeOrganizationId: scope.organization })
  }
}
