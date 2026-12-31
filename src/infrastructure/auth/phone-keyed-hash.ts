/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { resolveAuthSecret } from './auth-secret'

/** What a texted-code hash is of: one label per purpose, so no two hashes are comparable. */
export type PhoneHashPurpose = 'number' | 'code' | 'client' | 'account'

/**
 * The keyed hash (HMAC over SHA256 under the instance's auth secret) the texted-code
 * store keeps instead of `value`: a number, a code, a client address or an
 * account. Free of the auth library, so the erasure can find an erased
 * account's pending codes without loading it.
 */
export const phoneKeyedHash = (
  purpose: PhoneHashPurpose,
  value: string,
  secret: string = resolveAuthSecret()
): string =>
  createHmac('sha256', secret).update(`sovrium.phone.${purpose}\u0000${value}`).digest('base64url')
