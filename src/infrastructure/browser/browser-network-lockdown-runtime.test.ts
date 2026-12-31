/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  lockDownNetworkApis,
  networkLockdownSource,
  openThroughGuard,
} from './browser-network-lockdown-runtime'

const scope = globalThis as unknown as Record<string, unknown>

describe('the network lockdown a page runs first', () => {
  test('replaces every RTC and WebTransport global with a locked undefined', () => {
    // Names no runtime defines, so the test locks nothing real in this process.
    Object.assign(scope, {
      RTCLockdownProbe: class {},
      webkitRTCLockdownProbe: class {},
      WebTransportLockdownProbe: class {},
      KeptLockdownProbe: class {},
    })
    lockDownNetworkApis()
    for (const name of [
      'RTCLockdownProbe',
      'webkitRTCLockdownProbe',
      'WebTransportLockdownProbe',
    ]) {
      expect(scope[name]).toBeUndefined()
      const descriptor = Object.getOwnPropertyDescriptor(scope, name)
      expect(descriptor?.configurable).toBe(false)
      expect(descriptor?.writable).toBe(false)
    }
    expect(typeof scope['KeptLockdownProbe']).toBe('function')
  })

  test('is sent as a self-invoking source', () => {
    expect(networkLockdownSource.startsWith('(function openThroughGuard')).toBe(true)
    expect(networkLockdownSource).toContain(')();(function lockDownNetworkApis')
    expect(networkLockdownSource.endsWith(')()')).toBe(true)
  })
})

/** Run {@link openThroughGuard} on a page delivered as `deliveryType`; what it called, in order. */
const callsOn = (deliveryType: string | undefined): readonly string[] => {
  const calls: string[] = []
  const original = performance.getEntriesByType
  performance.getEntriesByType = (() =>
    deliveryType === undefined ? [] : [{ deliveryType }]) as never
  Object.assign(scope, {
    window: {
      stop: () => calls.push('stop'),
      location: { reload: () => calls.push('reload') },
    },
  })
  try {
    openThroughGuard()
  } finally {
    performance.getEntriesByType = original
    delete scope['window']
  }
  return calls
}

describe('a page opened from a copy fetched earlier', () => {
  test('is stopped, then asked for again', () => {
    expect(callsOn('navigational-prefetch')).toEqual(['stop', 'reload'])
  })

  test('any other page is left alone', () => {
    expect(callsOn('')).toEqual([])
    expect(callsOn('cache')).toEqual([])
    expect(callsOn(undefined)).toEqual([])
  })
})
