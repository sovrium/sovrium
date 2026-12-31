/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The activity API's rate limit: 60 requests per address and window on
 * `GET /api/activity` and on each `GET /api/activity/*`, over the window the
 * other user-facing limiters use (`getRateLimitWindowMs`, in
 * `auth-route-utils.ts`).
 */

import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { getRateLimitWindowMs } from './auth-route-utils'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { SlidingWindowConfig } from '@/infrastructure/process/sliding-window-limiter'

const activityLimiter = createSlidingWindowLimiter()

/** The activity budgets, over `windowMs`. */
const activityRateLimitConfigs = (
  windowMs: number
): Readonly<Record<string, SlidingWindowConfig>> => ({
  'GET:/api/activity': { windowMs, maxRequests: 60 },
  'GET:/api/activity/*': { windowMs, maxRequests: 60 },
})

/** The activity budgets under the window `env` sets. */
const getActivityRateLimitConfigs = (
  env: ProcessEnvShape
): Readonly<Record<string, SlidingWindowConfig>> =>
  activityRateLimitConfigs(getRateLimitWindowMs(env))

/** The budget a request draws on: which key applies does not depend on the window. */
const resolveActivityConfigKey = (method: string, path: string): string => {
  const exactKey = `${method}:${path}`
  return activityRateLimitConfigs(0)[exactKey] ? exactKey : `${method}:/api/activity/*`
}

const getActivityRateLimitKey = (method: string, path: string, ip: string): string =>
  `${resolveActivityConfigKey(method, path)}:${ip}`

export const isActivityRateLimitExceeded = (
  method: string,
  path: string,
  ip: string,
  env: ProcessEnvShape
): boolean => {
  const config = getActivityRateLimitConfigs(env)[resolveActivityConfigKey(method, path)]
  if (!config) return false
  return activityLimiter.isExceeded(getActivityRateLimitKey(method, path, ip), config)
}

export const recordActivityRateLimitRequest = (
  method: string,
  path: string,
  ip: string,
  env: ProcessEnvShape
): readonly number[] => {
  const config = getActivityRateLimitConfigs(env)[resolveActivityConfigKey(method, path)]
  if (!config) return []
  return activityLimiter.record(getActivityRateLimitKey(method, path, ip), config)
}

/**
 * Uses `getRateLimitWindowMs(env)` directly rather than the per-config windowMs
 * (the values are identical today).
 */
export const getActivityRateLimitRetryAfter = (
  method: string,
  path: string,
  ip: string,
  env: ProcessEnvShape
): number =>
  activityLimiter.getRetryAfter(
    getActivityRateLimitKey(method, path, ip),
    getRateLimitWindowMs(env)
  )
