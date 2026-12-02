/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { hashIp, resolveIpHashSalt } from '@/infrastructure/forms/ip-hash'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import type { Context } from 'hono'

/**
 * The digest a hosted form's per-submitter bucket counts under. A signed-in
 * submitter is counted on her ACCOUNT, so colleagues behind one office address
 * each get their own ten answers a minute; a visitor who is not signed in (or
 * a synthetic guest principal) is counted on her address, an IPv6 client by
 * its /64. The `account:` prefix is a key no address can produce. The per-form
 * ceiling and the ledger's `submitter_ip_hash` are unaffected.
 */
export const formRateLimitKeyHash = (
  c: Context,
  session: { readonly userId: string } | undefined
): string =>
  hashIp(
    resolveIpHashSalt(),
    session !== undefined && !isGuestSession(session.userId)
      ? `account:${session.userId}`
      : getRequestRateLimitKey(c)
  )
