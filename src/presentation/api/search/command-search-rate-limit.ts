/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Per-client rate limiter for `GET /api/command-search` (in-memory sliding
 * window) — the pages command search hardening requirement, [internal ref].
 *
 * `/api/command-search` is the only UNAUTHENTICATED surface in the app that
 * performs an unbounded multi-table scan: the route works without a session and
 * simply reports `favorited: false` for everything. Every sibling scanning
 * surface is already limited (`/api/tables/*` records + activity, `/api/ai/chat`);
 * this one was missed, and it is the endpoint behind the
 * production Gateway Timeout recorded as GlitchTip `SOVRIUM-WEBSITE-3`.
 *
 * Built on the shared `createSlidingWindowLimiter()` primitive and its 429 envelope verbatim — a
 * second spelling of "you are rate limited" is a client-side branch nobody
 * asked for.
 *
 * The key is the **client IP**, not `session.userId`: a limiter running after
 * `requireAuth()` can rely on a session being present, but an anonymous caller
 * here has no id to key on. Anything coarser
 * (a global counter) would let one abusive client lock out every reader, which
 * converts an abuse problem into an outage. The address comes from the canonical
 * `getRequestRateLimitKey` (an IPv6 client by its /64) so a forged forwarding header cannot buy a fresh bucket
 * here that it cannot buy at any other abuse-controlled endpoint.
 *
 * Operator-tunable env-var contract (both optional):
 *  - `COMMAND_SEARCH_RATE_LIMIT_MAX`       max requests per window (default 30)
 *  - `COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS` window length in ms (default 60_000)
 *
 * 30 rather than the activity limiter's order of magnitude because each request
 * here is far more expensive, and it still clears a fast typist: debounced palette input produces
 * a handful of requests per search, not dozens.
 *
 * Caveat inherited from the shared primitive: the `Map` is process-local, so
 * this is correct only for single-process deployments — which is exactly the
 * E2E test topology (one server process per test).
 */

import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { MiddlewareHandler } from 'hono'

const limiter = createSlidingWindowLimiter()

/** Default sliding-window length when `COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS` is unset. */
const DEFAULT_WINDOW_MS = 60_000

/** Default request ceiling when `COMMAND_SEARCH_RATE_LIMIT_MAX` is unset. */
const DEFAULT_MAX_REQUESTS = 30

/** Resolved configuration for the command-search rate limiter. */
interface CommandSearchRateLimitConfig {
  readonly windowMs: number
  readonly maxRequests: number
}

/**
 * Resolve the command-search rate-limit config from `env`. Read fresh on every
 * call so a test that sets the env vars per server boot is honoured.
 */
export const resolveCommandSearchRateLimitConfig = (
  env: ProcessEnvShape
): CommandSearchRateLimitConfig => ({
  windowMs: parsePositiveIntEnv(env['COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS']) ?? DEFAULT_WINDOW_MS,
  maxRequests: parsePositiveIntEnv(env['COMMAND_SEARCH_RATE_LIMIT_MAX']) ?? DEFAULT_MAX_REQUESTS,
})

export interface CommandSearchRateLimitDecision {
  /** True when the attempt is rate-limited and must be rejected with 429. */
  readonly limited: boolean
  /** Whole seconds until the oldest in-window timestamp falls out (429 only). */
  readonly retryAfter: number
}

/**
 * Record a palette search attempt for `clientIp` and decide whether it is
 * rate-limited.
 *
 * When `limited` is true the attempt is NOT recorded (so the window does not
 * keep extending under sustained load) and `retryAfter` carries the number of
 * whole seconds until the oldest in-window timestamp falls out.
 */
export const checkCommandSearchRateLimit = (
  clientIp: string,
  env: ProcessEnvShape
): CommandSearchRateLimitDecision => {
  const { windowMs, maxRequests } = resolveCommandSearchRateLimitConfig(env)
  const { limited, retryAfter } = limiter.consume(clientIp, { windowMs, maxRequests })
  return { limited, retryAfter }
}

/**
 * Hono middleware enforcing the per-client-IP command-search rate limit.
 *
 * Mounted on `/api/command-search` UNCONDITIONALLY in `compose-api-routes.ts`,
 * outside the auth guards and with or without `app.auth` — because the route
 * itself is reachable either way. It runs BEFORE the handler so a rejected request never
 * reaches the per-table fan-out it is there to bound.
 */
export const commandSearchRateLimitMiddleware: MiddlewareHandler = async (c, next) => {
  const decision = checkCommandSearchRateLimit(getRequestRateLimitKey(c), requestEnv(c))
  if (decision.limited) {
    return rateLimitedResponse(c, decision.retryAfter)
  }

  await next()
}
