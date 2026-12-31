/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectDevModePhases } from './dev-mode-phases'

const DEV_ON = {
  SOVRIUM_DEV_MODE: 'on',
  SOVRIUM_DEV_EMAIL: 'admin@crm.local',
  SOVRIUM_DEV_PASSWORD: 'sovrium-dev-password',
}

const publicOrigin = (): string => 'app.example.com'
const loopback = (): string => '127.0.0.1'

describe('collectDevModePhases', () => {
  test('warns once, naming the host, the email and the variable, on a public origin', () => {
    const phases = collectDevModePhases(undefined, DEV_ON, publicOrigin)
    expect(phases).toHaveLength(1)
    expect(phases[0]?.type).toBe('warning')
    expect(phases[0]?.label).toContain('Dev mode is on')
    expect(phases[0]?.label).toContain('app.example.com')
    expect(phases[0]?.label).toContain('admin@crm.local')
    expect(phases[0]?.label).toContain('SOVRIUM_DEV_MODE')
  })

  test('is silent on a loopback origin', () => {
    expect(collectDevModePhases(undefined, DEV_ON, loopback)).toEqual([])
  })

  test('is silent when dev mode is off, whatever the origin', () => {
    expect(
      collectDevModePhases(undefined, { ...DEV_ON, SOVRIUM_DEV_MODE: '' }, publicOrigin)
    ).toEqual([])
    expect(collectDevModePhases(undefined, {}, publicOrigin)).toEqual([])
  })

  test('is silent when SOVRIUM_DEV_PUBLIC says the public address is deliberate', () => {
    expect(
      collectDevModePhases(undefined, { ...DEV_ON, SOVRIUM_DEV_PUBLIC: 'on' }, publicOrigin)
    ).toEqual([])
  })

  test('still warns when SOVRIUM_DEV_PUBLIC is empty', () => {
    expect(
      collectDevModePhases(undefined, { ...DEV_ON, SOVRIUM_DEV_PUBLIC: '' }, publicOrigin)
    ).toHaveLength(1)
  })

  test('still warns without credentials, naming no email', () => {
    const phases = collectDevModePhases(undefined, { SOVRIUM_DEV_MODE: 'on' }, publicOrigin)
    expect(phases).toHaveLength(1)
    expect(phases[0]?.label).not.toContain('@')
  })

  test('passes the bind host to the resolver', () => {
    const seen: Array<string | undefined> = []
    collectDevModePhases('0.0.0.0', DEV_ON, (host) => {
      seen.push(host)
      return 'localhost'
    })
    expect(seen).toEqual(['0.0.0.0'])
  })
})
