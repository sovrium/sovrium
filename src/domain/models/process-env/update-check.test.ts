/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isNetworkDisabled, resolveUpdateCheck } from './update-check'

const DEV = { isDevBuild: () => true }
const RELEASE = { isDevBuild: () => false }

describe('resolveUpdateCheck', () => {
  test('a development build skips the check when the switch is unset, empty or auto', () => {
    expect(resolveUpdateCheck({}, DEV)).toBe(false)
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: '' }, DEV)).toBe(false)
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'auto' }, DEV)).toBe(false)
  })

  test('a released binary checks when the switch is unset, empty or auto', () => {
    expect(resolveUpdateCheck({}, RELEASE)).toBe(true)
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: '' }, RELEASE)).toBe(true)
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'auto' }, RELEASE)).toBe(true)
  })

  test('on forces the check, even on a development build', () => {
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'on' }, DEV)).toBe(true)
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: ' ON ' }, DEV)).toBe(true)
  })

  test('off turns it off on every build', () => {
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'off' }, RELEASE)).toBe(false)
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'Off' }, DEV)).toBe(false)
  })

  test('a disabled network beats every value, on included', () => {
    expect(
      resolveUpdateCheck({ SOVRIUM_DISABLE_NETWORK: '1', SOVRIUM_UPDATE_CHECK: 'on' }, RELEASE)
    ).toBe(false)
    expect(resolveUpdateCheck({ SOVRIUM_DISABLE_NETWORK: '1' }, RELEASE)).toBe(false)
  })

  test('the build is asked about only when the switch leaves it to the build', () => {
    const asked = { count: 0 }
    const build = {
      isDevBuild: () => {
        asked.count += 1
        return true
      },
    }
    resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'off' }, build)
    resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'on' }, build)
    resolveUpdateCheck({ SOVRIUM_DISABLE_NETWORK: '1' }, build)
    expect(asked.count).toBe(0)
    resolveUpdateCheck({}, build)
    expect(asked.count).toBe(1)
  })

  test('an unrecognised value reads as auto rather than stopping a start', () => {
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'yes' }, RELEASE)).toBe(true)
    expect(resolveUpdateCheck({ SOVRIUM_UPDATE_CHECK: 'yes' }, DEV)).toBe(false)
  })
})

describe('isNetworkDisabled', () => {
  test('only the value 1 disables the network', () => {
    expect(isNetworkDisabled({ SOVRIUM_DISABLE_NETWORK: '1' })).toBe(true)
    expect(isNetworkDisabled({ SOVRIUM_DISABLE_NETWORK: '' })).toBe(false)
    expect(isNetworkDisabled({})).toBe(false)
  })
})
