/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  PLATFORM_ENV_NAME_PATTERN,
  appEnvBatchRequestSchema,
  appEnvResultsResponseSchema,
  appEnvUnsetRequestSchema,
  envValueProblem,
  redeployResponseSchema,
} from './app-env'

describe('appEnvBatchRequestSchema', () => {
  test('carries at least one variable; its kind and the overwrite flag may be left out', () => {
    const body = { vars: [{ name: 'BREVO_API_KEY', value: 'xkeysib-1' }] }
    expect(decodeOrThrow(appEnvBatchRequestSchema)(body)).toEqual(body)
    const plain = {
      vars: [{ name: 'ANALYTICS_SITE_ID', value: 'atelier', secret: false }],
      overwrite: true,
    }
    expect(decodeOrThrow(appEnvBatchRequestSchema)(plain)).toEqual(plain)
    expect(() => decodeOrThrow(appEnvBatchRequestSchema)({ vars: [] })).toThrow()
    expect(() =>
      decodeOrThrow(appEnvBatchRequestSchema)({ vars: [{ name: 'brevo_api_key', value: 'x' }] })
    ).toThrow()
  })
})

describe('appEnvUnsetRequestSchema', () => {
  test('needs at least one well-formed name', () => {
    expect(decodeOrThrow(appEnvUnsetRequestSchema)({ unset: ['BREVO_API_KEY'] }).unset).toEqual([
      'BREVO_API_KEY',
    ])
    expect(() => decodeOrThrow(appEnvUnsetRequestSchema)({ unset: [] })).toThrow()
  })
})

describe('appEnvResultsResponseSchema', () => {
  test('reads the results of a push and of a removal, with a reason for a refusal', () => {
    const pushed = decodeOrThrow(appEnvResultsResponseSchema)({
      results: [
        { name: 'BREVO_API_KEY', result: 'added' },
        { name: 'PORT', result: 'refused', reason: 'reserved-name' },
      ],
    })
    expect(pushed.results.map((entry) => entry.result)).toEqual(['added', 'refused'])
    const removed = decodeOrThrow(appEnvResultsResponseSchema)({
      results: [
        { name: 'BREVO_API_KEY', result: 'removed' },
        { name: 'MAILCHIMP_KEY', result: 'absent' },
      ],
    })
    expect(removed.results.map((entry) => entry.result)).toEqual(['removed', 'absent'])
    expect(() =>
      decodeOrThrow(appEnvResultsResponseSchema)({ results: [{ name: 'X', result: 'saved' }] })
    ).toThrow()
  })
})

describe('redeployResponseSchema', () => {
  test('reads the new deployment', () => {
    expect(
      decodeOrThrow(redeployResponseSchema)({
        deploymentId: '43',
        status: 'queued',
        rollbackOf: '42',
      }).deploymentId
    ).toBe('43')
  })
})

describe('PLATFORM_ENV_NAME_PATTERN', () => {
  test('matches the names the platform sets and not an app variable', () => {
    for (const name of ['PORT', 'BASE_URL', 'AUTH_SECRET', 'SOVRIUM_ENCRYPTION_KEY', 'NODE_ENV']) {
      expect(PLATFORM_ENV_NAME_PATTERN.test(name)).toBe(true)
    }
    expect(PLATFORM_ENV_NAME_PATTERN.test('BREVO_API_KEY')).toBe(false)
  })
})

describe('envValueProblem', () => {
  test('names why a value would be refused or reach the app altered', () => {
    expect(envValueProblem('xkeysib-1')).toBeUndefined()
    expect(envValueProblem('')).toBe('it is empty')
    expect(envValueProblem('one\ntwo')).toBe('it spans more than one line')
    expect(envValueProblem('C:\\path')).toBe('it holds a backslash')
    expect(envValueProblem('"quoted"')).toBe('it starts with a quote')
    expect(envValueProblem(' padded')).toBe('it starts or ends with a blank')
  })
})
