/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isGuestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { PHONE_VERIFY_PATH, phoneStrategyOf } from '@/domain/models/app/auth/phone-sign-in-service'
import {
  isWalletPlaceholderAddress,
  WALLET_SIGN_IN_PATH,
  walletStrategyOf,
} from '@/domain/models/app/auth/wallet-sign-in-service'
import type { GuestHookCtx } from './guest-accounts'
import type { Auth } from '@/domain/models/app/auth'

/**
 * Whether `user` is the account a phone sign-in writes: the phone strategy is
 * declared, the request is a texted code's confirmation, the number is
 * confirmed, and the address is the engine's placeholder. With the guest
 * sign-in, the only road that writes an account without an address its owner
 * can reach (`auth-database-hooks.ts`).
 */
export const isPhoneCreation = (
  user: Readonly<Record<string, unknown>>,
  ctx: GuestHookCtx | null,
  authConfig: Auth | undefined
): boolean =>
  phoneStrategyOf({ auth: authConfig }) !== undefined &&
  ctx?.path === PHONE_VERIFY_PATH &&
  user['phoneNumberVerified'] === true &&
  typeof user['phoneNumber'] === 'string' &&
  isGuestPlaceholderAddress(user['email'])

/**
 * Whether `user` is the account a wallet sign-in writes: the wallet strategy
 * is declared, the request is a wallet sign-in, and the address is the
 * engine's wallet placeholder. The third road that writes an account without
 * an address its owner can reach.
 */
export const isWalletCreation = (
  user: Readonly<Record<string, unknown>>,
  ctx: GuestHookCtx | null,
  authConfig: Auth | undefined
): boolean =>
  walletStrategyOf({ auth: authConfig }) !== undefined &&
  ctx?.path === WALLET_SIGN_IN_PATH &&
  isWalletPlaceholderAddress(user['email'])
