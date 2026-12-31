/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findBundlePublicKey,
  isHostActionsEnabled,
  parsePublicKeyring,
  parseSovriumBundlePublicKeys,
  parseSovriumHostActions,
  resolveEnginesDir,
  resolveInstancesDir,
  resolveJournalctlPath,
  resolveSystemctlPath,
} from './host-actions'

const KEY_A = Buffer.alloc(32, 1).toString('base64')
const KEY_B = Buffer.alloc(32, 2).toString('base64')

describe('SOVRIUM_HOST_ACTIONS', () => {
  test('1 and true switch it on; unset and empty leave it off', () => {
    expect(isHostActionsEnabled({ SOVRIUM_HOST_ACTIONS: '1' })).toBe(true)
    expect(isHostActionsEnabled({ SOVRIUM_HOST_ACTIONS: 'TRUE' })).toBe(true)
    expect(isHostActionsEnabled({ SOVRIUM_HOST_ACTIONS: '' })).toBe(false)
    expect(isHostActionsEnabled({})).toBe(false)
    expect(isHostActionsEnabled({ SOVRIUM_HOST_ACTIONS: 'yes' })).toBe(false)
  })

  test('the boot refuses any other value', () => {
    expect(parseSovriumHostActions({ SOVRIUM_HOST_ACTIONS: '1' })).toBe(true)
    expect(parseSovriumHostActions({ SOVRIUM_HOST_ACTIONS: '' })).toBe(false)
    expect(parseSovriumHostActions({})).toBe(false)
    expect(() => parseSovriumHostActions({ SOVRIUM_HOST_ACTIONS: 'on' })).toThrow(
      /SOVRIUM_HOST_ACTIONS must be 1, true or empty/
    )
  })
})

describe('paths', () => {
  test('the instances directory is unset unless given', () => {
    expect(resolveInstancesDir({})).toBeUndefined()
    expect(resolveInstancesDir({ SOVRIUM_INSTANCES_DIR: ' /srv/instances ' })).toBe(
      '/srv/instances'
    )
  })

  test('systemctl and journalctl default to the PATH', () => {
    expect(resolveSystemctlPath({})).toBe('systemctl')
    expect(resolveJournalctlPath({ SOVRIUM_JOURNALCTL_PATH: '' })).toBe('journalctl')
    expect(resolveSystemctlPath({ SOVRIUM_SYSTEMCTL_PATH: '/stub/systemctl' })).toBe(
      '/stub/systemctl'
    )
  })
})

describe('SOVRIUM_BUNDLE_PUBLIC_KEYS', () => {
  test('reads every entry of the keyring', () => {
    expect(
      parseSovriumBundlePublicKeys({
        SOVRIUM_BUNDLE_PUBLIC_KEYS: `cloud-2026:${KEY_A}, cloud-2027:${KEY_B}`,
      })
    ).toEqual([
      { keyId: 'cloud-2026', publicKey: KEY_A },
      { keyId: 'cloud-2027', publicKey: KEY_B },
    ])
    expect(parseSovriumBundlePublicKeys({})).toEqual([])
  })

  test('refuses an entry without an identifier or with a key that is not 32 bytes', () => {
    expect(() => parseSovriumBundlePublicKeys({ SOVRIUM_BUNDLE_PUBLIC_KEYS: KEY_A })).toThrow(
      /is not <id>:<base64>/
    )
    expect(() =>
      parseSovriumBundlePublicKeys({ SOVRIUM_BUNDLE_PUBLIC_KEYS: 'cloud:aGk=' })
    ).toThrow(/not 32 bytes/)
  })

  test('finds one key by identifier and nothing else', () => {
    const env = { SOVRIUM_BUNDLE_PUBLIC_KEYS: `cloud-2026:${KEY_A},cloud-2027:${KEY_B}` }
    expect(findBundlePublicKey('cloud-2027', env)).toBe(KEY_B)
    expect(findBundlePublicKey('cloud-2025', env)).toBeUndefined()
  })
})

describe('parsePublicKeyring', () => {
  test('reads any variable in the same format and names it when refusing', () => {
    expect(parsePublicKeyring('OTHER_KEYS', { OTHER_KEYS: `release-2026:${KEY_A}` })).toEqual([
      { keyId: 'release-2026', publicKey: KEY_A },
    ])
    expect(() => parsePublicKeyring('OTHER_KEYS', { OTHER_KEYS: 'release:aGk=' })).toThrow(
      /^OTHER_KEYS must be/
    )
  })
})

describe('resolveEnginesDir', () => {
  test('defaults to /var/lib/sovrium/engines, and reads SOVRIUM_ENGINES_DIR', () => {
    expect(resolveEnginesDir({})).toBe('/var/lib/sovrium/engines')
    expect(resolveEnginesDir({ SOVRIUM_ENGINES_DIR: '  ' })).toBe('/var/lib/sovrium/engines')
    expect(resolveEnginesDir({ SOVRIUM_ENGINES_DIR: '/srv/engines' })).toBe('/srv/engines')
  })
})
