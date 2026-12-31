/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { UserSession } from '@/application/ports/contracts/user-session'

/**
 * Who a files door asks about a stored file for: the account signed in, and how
 * her session was opened, or a visitor. A feature of the engine reads the second
 * where its own page does (a run is read by an administrator on a passkey's
 * session where the app requires one).
 */
export const fileReaderOf = (session: UserSession | undefined) => ({
  userId: session?.userId,
  signInMethod: session?.signInMethod,
})
