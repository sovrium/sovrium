/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ErasureCoverageEntry } from './account-purge-coverage'

/**
 * The erasure verdicts of an account's sign-in material, spread into
 * `ERASURE_COVERAGE` (`account-purge-coverage.ts`): its linked identity
 * providers, second factor, passkeys, wallet addresses and pending tokens.
 * Each is deleted with the account, by `purgeAccount` (`account-purge.ts`)
 * or by its own step.
 */
export const SIGN_IN_ERASURE_COVERAGE: Readonly<Record<string, ErasureCoverageEntry>> = {
  'auth.account': {
    verdict: 'delete',
    columns: ['user_id'],
    reason:
      'Linked identity providers, holding the password hash and OAuth secrets. ' +
      'Deleted explicitly by `purgeAccount` (step 9) before the user row.',
  },
  'auth.two_factor': {
    verdict: 'delete',
    columns: ['user_id'],
    reason: 'TOTP secrets and backup codes. Deleted explicitly by `purgeAccount` (step 7).',
  },
  'auth.passkey': {
    verdict: 'delete',
    columns: ['user_id'],
    reason: 'Passkey public keys. Deleted explicitly by `purgeAccount` (step 7); also cascades.',
  },
  'auth.wallet_address': {
    verdict: 'delete',
    columns: ['user_id'],
    reason:
      'The wallet addresses an account signs in with. Deleted explicitly by `purgeAccount` (step 7); also cascades.',
  },
  'auth.verification': {
    verdict: 'delete',
    columns: [],
    reason: 'Pending tokens, owned by id or address: see `account-purge-verification.ts`.',
  },
}
