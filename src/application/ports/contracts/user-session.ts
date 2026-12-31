/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

/**
 * User session interface for application layer
 *
 * Structurally compatible with Better Auth's Session type
 * so infrastructure implementations can accept it without conversion.
 * Application layer uses this instead of importing from infrastructure.
 */
export interface UserSession {
  readonly id: string
  readonly userId: string
  readonly token: string
  readonly expiresAt: Date
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly ipAddress: string | null
  readonly userAgent: string | null
  readonly impersonatedBy: string | null
  readonly activeOrganizationId: string | null
  /**
   * The account's stored `role` column, as the page's own session lookup read
   * it with the session: the reads the page makes as her start from it rather
   * than read it again. Absent when the lookup did not read one.
   */
  readonly storedRole?: string
  /**
   * The language the account chose, read with the session: what the reader's
   * pages are drawn in at an address naming no language. Absent when she chose
   * none.
   */
  readonly storedLanguage?: string
  /** How the session was opened: `passkey`, or `null` for every other way in. */
  readonly signInMethod: string | null
  /**
   * The scope of the API key the session stands for, when the request
   * presented one: what the key may do and where it works. Absent on every
   * session a key did not open.
   */
  readonly apiKeyScope?: ApiKeyScopeAnswer
  /** The name of that key, as its owner gave it; `null` when she gave none. */
  readonly apiKeyName?: string | null
}
