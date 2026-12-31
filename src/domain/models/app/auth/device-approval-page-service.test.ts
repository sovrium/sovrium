/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  deviceApprovalPath,
  deviceCodeInHalves,
  drawsDeviceApproval,
} from './device-approval-page-service'

describe('deviceApprovalPath', () => {
  test('carries the code as the page reads it back', () => {
    expect(deviceApprovalPath(undefined)).toBe('/device')
    expect(deviceApprovalPath('WDJBMJHT')).toBe('/device?user_code=WDJBMJHT')
    const typed = 'wd&j b=#'
    const { searchParams } = new URL(deviceApprovalPath(typed), 'https://app.example')
    expect(searchParams.get('user_code')).toBe(typed)
  })
})

describe('deviceCodeInHalves', () => {
  test('puts the dash in the middle, whatever the length', () => {
    expect(deviceCodeInHalves('WDJBMJHT')).toBe('WDJB-MJHT')
    expect(deviceCodeInHalves('ABCDE')).toBe('AB-CDE')
  })
})

describe('drawsDeviceApproval', () => {
  const auth = { deviceAuthorization: true, apiKeys: true } as const

  test('is on with the option and the keys it hands out, and in no other app', () => {
    expect(drawsDeviceApproval({})).toBe(false)
    expect(drawsDeviceApproval({ auth: { apiKeys: true } })).toBe(false)
    expect(drawsDeviceApproval({ auth: { deviceAuthorization: true } })).toBe(false)
    expect(drawsDeviceApproval({ auth })).toBe(true)
  })

  test('leaves the path to a page of the app', () => {
    expect(drawsDeviceApproval({ auth, pages: [{ path: '/' }] })).toBe(true)
    expect(drawsDeviceApproval({ auth, pages: [{ path: '/' }, { path: '/device' }] })).toBe(false)
  })
})
