/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaredMetricsToken,
  METRICS_TOKEN_MIN_LENGTH,
  METRICS_TOKEN_VARIABLE,
  metricsTokenRefusal,
  parseMetricsEndpointConfig,
} from './metrics-endpoint'

const GOOD_TOKEN = 'k3v9-Rq7t-Wm2x-Lp8z-Hn4c-Bd6f-Yj1s'

describe('parseMetricsEndpointConfig', () => {
  test('the endpoint is off when the variable is unset, empty or blank', () => {
    expect(parseMetricsEndpointConfig({}).token).toBeUndefined()
    expect(parseMetricsEndpointConfig({ SOVRIUM_METRICS_TOKEN: undefined }).token).toBeUndefined()
    expect(parseMetricsEndpointConfig({ SOVRIUM_METRICS_TOKEN: '' }).token).toBeUndefined()
    expect(parseMetricsEndpointConfig({ SOVRIUM_METRICS_TOKEN: '   ' }).token).toBeUndefined()
  })

  test('a token of 32 characters or more turns the endpoint on, kept as written', () => {
    expect(GOOD_TOKEN.length).toBeGreaterThanOrEqual(METRICS_TOKEN_MIN_LENGTH)
    expect(parseMetricsEndpointConfig({ SOVRIUM_METRICS_TOKEN: GOOD_TOKEN }).token).toBe(GOOD_TOKEN)
    const exactly32 = 'a'.repeat(METRICS_TOKEN_MIN_LENGTH)
    expect(parseMetricsEndpointConfig({ SOVRIUM_METRICS_TOKEN: exactly32 }).token).toBe(exactly32)
  })

  test('a token shorter than 32 characters refuses the start, naming the variable', () => {
    const short = 'a'.repeat(METRICS_TOKEN_MIN_LENGTH - 1)
    expect(() => parseMetricsEndpointConfig({ SOVRIUM_METRICS_TOKEN: short })).toThrow(
      new RegExp(METRICS_TOKEN_VARIABLE)
    )
  })

  test('a token holding whitespace refuses the start', () => {
    expect(() =>
      parseMetricsEndpointConfig({ SOVRIUM_METRICS_TOKEN: `${GOOD_TOKEN} extra` })
    ).toThrow(/SOVRIUM_METRICS_TOKEN/)
    expect(() => parseMetricsEndpointConfig({ SOVRIUM_METRICS_TOKEN: ` ${GOOD_TOKEN}` })).toThrow(
      /SOVRIUM_METRICS_TOKEN/
    )
  })

  test('the refusal never carries the value or its length', () => {
    const secret = 'sh0rt-secret-value'
    const refusal = metricsTokenRefusal(secret)
    expect(refusal).toBeDefined()
    expect(refusal).not.toContain(secret)
    expect(refusal).not.toContain(String(secret.length))
  })

  test('no refusal for an acceptable or absent token', () => {
    expect(metricsTokenRefusal(undefined)).toBeUndefined()
    expect(metricsTokenRefusal('')).toBeUndefined()
    expect(metricsTokenRefusal(GOOD_TOKEN)).toBeUndefined()
  })
})

describe('declaredMetricsToken', () => {
  test('a valid token is read; unset, blank or refused reads as off', () => {
    expect(declaredMetricsToken({ SOVRIUM_METRICS_TOKEN: GOOD_TOKEN })).toBe(GOOD_TOKEN)
    expect(declaredMetricsToken({})).toBeUndefined()
    expect(declaredMetricsToken({ SOVRIUM_METRICS_TOKEN: '   ' })).toBeUndefined()
    expect(declaredMetricsToken({ SOVRIUM_METRICS_TOKEN: 'short' })).toBeUndefined()
    expect(declaredMetricsToken({ SOVRIUM_METRICS_TOKEN: `${GOOD_TOKEN} x` })).toBeUndefined()
  })
})
