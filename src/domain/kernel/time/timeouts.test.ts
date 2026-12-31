/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FILE_SOURCE_FETCH_TIMEOUT_MS,
  HTTP_REQUEST_TIMEOUT_MS,
  OAUTH_CALLBACK_TIMEOUT_MS,
  OAUTH_STATE_TTL_MS,
  SHARE_LINK_RATE_LIMIT_MAX_PER_WINDOW,
  SHARE_LINK_RATE_LIMIT_WINDOW_SECONDS,
} from './timeouts'

/**
 * These tests are intentionally small. The module exports plain
 * constants — there is no behavior to assert. The value of these tests
 * is regression-safety: someone who accidentally sets a timeout to a
 * negative number, zero, or a wildly off-magnitude value gets a clear
 * failure here instead of subtle production behavior changes.
 *
 * Each constant has a sanity bound (positive AND within an order of
 * magnitude of its expected value) — tightening these is fine if a
 * real change requires it; loosening them defeats the purpose.
 */

describe('timeout constants', () => {
  test('HTTP_REQUEST_TIMEOUT_MS is a positive integer in the 1s-30s range', () => {
    expect(Number.isInteger(HTTP_REQUEST_TIMEOUT_MS)).toBe(true)
    expect(HTTP_REQUEST_TIMEOUT_MS).toBeGreaterThanOrEqual(1000)
    expect(HTTP_REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(30_000)
  })

  test('OAUTH_CALLBACK_TIMEOUT_MS is a positive integer in the 1s-60s range', () => {
    expect(Number.isInteger(OAUTH_CALLBACK_TIMEOUT_MS)).toBe(true)
    expect(OAUTH_CALLBACK_TIMEOUT_MS).toBeGreaterThanOrEqual(1000)
    expect(OAUTH_CALLBACK_TIMEOUT_MS).toBeLessThanOrEqual(60_000)
  })

  test('OAUTH_CALLBACK_TIMEOUT_MS is at least as long as HTTP_REQUEST_TIMEOUT_MS', () => {
    // OAuth token endpoints are typically slower than generic HTTP requests
    // (cold-start cloud functions, IdP cross-region hops). Enforces the
    // invariant the module's docstring claims.
    expect(OAUTH_CALLBACK_TIMEOUT_MS).toBeGreaterThanOrEqual(HTTP_REQUEST_TIMEOUT_MS)
  })

  test('FILE_SOURCE_FETCH_TIMEOUT_MS is a positive integer in the 1s-120s range', () => {
    expect(Number.isInteger(FILE_SOURCE_FETCH_TIMEOUT_MS)).toBe(true)
    expect(FILE_SOURCE_FETCH_TIMEOUT_MS).toBeGreaterThanOrEqual(1000)
    expect(FILE_SOURCE_FETCH_TIMEOUT_MS).toBeLessThanOrEqual(120_000)
  })

  test('FILE_SOURCE_FETCH_TIMEOUT_MS is at least as long as HTTP_REQUEST_TIMEOUT_MS', () => {
    // A remote file download is a bulk transfer, so it must never be given a
    // tighter budget than a plain API call. Enforces the invariant the
    // module's docstring claims.
    expect(FILE_SOURCE_FETCH_TIMEOUT_MS).toBeGreaterThanOrEqual(HTTP_REQUEST_TIMEOUT_MS)
  })

  test('OAUTH_STATE_TTL_MS is at least 1 minute (slow-human flows) and at most 1 hour', () => {
    expect(Number.isInteger(OAUTH_STATE_TTL_MS)).toBe(true)
    expect(OAUTH_STATE_TTL_MS).toBeGreaterThanOrEqual(60_000)
    expect(OAUTH_STATE_TTL_MS).toBeLessThanOrEqual(3_600_000)
  })

  test('SHARE_LINK_RATE_LIMIT_WINDOW_SECONDS is a positive integer ≤ 1 hour', () => {
    expect(Number.isInteger(SHARE_LINK_RATE_LIMIT_WINDOW_SECONDS)).toBe(true)
    expect(SHARE_LINK_RATE_LIMIT_WINDOW_SECONDS).toBeGreaterThan(0)
    expect(SHARE_LINK_RATE_LIMIT_WINDOW_SECONDS).toBeLessThanOrEqual(3600)
  })

  test('SHARE_LINK_RATE_LIMIT_MAX_PER_WINDOW is a positive integer ≤ 1000', () => {
    expect(Number.isInteger(SHARE_LINK_RATE_LIMIT_MAX_PER_WINDOW)).toBe(true)
    expect(SHARE_LINK_RATE_LIMIT_MAX_PER_WINDOW).toBeGreaterThan(0)
    expect(SHARE_LINK_RATE_LIMIT_MAX_PER_WINDOW).toBeLessThanOrEqual(1000)
  })
})
