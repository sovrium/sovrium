/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  faultInjectionPublicOriginRefusal,
  isActionFaultInjected,
  isPageFaultInjected,
  parseFaultInjection,
} from './fault-injection'

describe('parseFaultInjection', () => {
  test('names no fault when unset or unknown', () => {
    expect(parseFaultInjection({})).toBeUndefined()
    expect(parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'widget' })).toBeUndefined()
    expect(parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'action:' })).toBeUndefined()
  })

  test('reads start, crash and action faults, with their detail', () => {
    expect(parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'start' })).toEqual({
      kind: 'start',
      value: 'start',
    })
    expect(
      parseFaultInjection({
        SOVRIUM_FAULT_INJECTION: 'crash',
        SOVRIUM_FAULT_INJECTION_DETAIL: 'while signing',
      })
    ).toEqual({ kind: 'crash', value: 'crash', detail: 'while signing' })
    expect(parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'action:stock-sync' })).toEqual({
      kind: 'action',
      value: 'action:stock-sync',
      automation: 'stock-sync',
    })
  })

  test('is ignored in production', () => {
    expect(
      parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'crash', NODE_ENV: 'production' })
    ).toBeUndefined()
  })

  test('is ignored on a public origin, whatever NODE_ENV says', () => {
    expect(
      parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'start', BASE_URL: 'https://app.example.com' })
    ).toBeUndefined()
    expect(
      parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'start', SOVRIUM_BIND_HOST: '0.0.0.0' })
    ).toBeUndefined()
  })

  test('targets one automation only', () => {
    const env = { SOVRIUM_FAULT_INJECTION: 'action:stock-sync' }
    expect(isActionFaultInjected(env, 'stock-sync')).toBe(true)
    expect(isActionFaultInjected(env, 'price-check')).toBe(false)
  })

  test('reads a page fault naming one URL path, never a relative one', () => {
    expect(parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'page:/about' })).toEqual({
      kind: 'page',
      value: 'page:/about',
      path: '/about',
    })
    expect(parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'page:about' })).toBeUndefined()
    expect(parseFaultInjection({ SOVRIUM_FAULT_INJECTION: 'page:' })).toBeUndefined()
  })

  test('breaks the render of that path only, and never in production', () => {
    const env = { SOVRIUM_FAULT_INJECTION: 'page:/_admin/records/invoices' }
    expect(isPageFaultInjected(env, '/_admin/records/invoices')).toBe(true)
    expect(isPageFaultInjected(env, '/_admin/records')).toBe(false)
    expect(
      isPageFaultInjected({ ...env, NODE_ENV: 'production' }, '/_admin/records/invoices')
    ).toBe(false)
  })
})

describe('faultInjectionPublicOriginRefusal', () => {
  test('refuses the seam on a public origin, naming the variable and BASE_URL', () => {
    const refusal = faultInjectionPublicOriginRefusal({
      SOVRIUM_FAULT_INJECTION: 'start',
      BASE_URL: 'https://app.example.com',
    })
    expect(refusal).toContain('SOVRIUM_FAULT_INJECTION')
    expect(refusal).toContain('BASE_URL')
  })

  test('has nothing to refuse when the seam is unset or the origin is loopback', () => {
    expect(faultInjectionPublicOriginRefusal({ BASE_URL: 'https://app.example.com' })).toBe(
      undefined
    )
    expect(faultInjectionPublicOriginRefusal({ SOVRIUM_FAULT_INJECTION: 'start' })).toBe(undefined)
  })
})
