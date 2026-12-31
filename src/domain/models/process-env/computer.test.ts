/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  COMPUTER_FOLDER_NAME,
  computerAccessRefusal,
  computerEnvRefusal,
  computerFolderVariable,
  computerGrantRefusal,
  computerServerBindingRefusal,
  DEFAULT_COMPUTER_KEEP_AWAKE_MAX_MS,
  isAbsoluteTestHostDir,
  parseComputerEnv,
  type ComputerConfig,
} from './computer'

const configOf = (env: Record<string, string | undefined>): ComputerConfig => {
  const parsed = parseComputerEnv(env)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.config
}

describe('parseComputerEnv', () => {
  test('is off on a server and on in the desktop app when nothing is set', () => {
    const server = configOf({})
    expect(server.access).toBe('off')
    expect(server.accessDefaulted).toBe(true)
    expect(server.keepAwakeMaxMs).toBe(DEFAULT_COMPUTER_KEEP_AWAKE_MAX_MS)
    const desktop = configOf({ SOVRIUM_INSTALL_METHOD: 'desktop' })
    expect(desktop.access).toBe('on')
    expect(desktop.desktop).toBe(true)
  })

  test('honours off in the desktop app and on on a server, in any letter case', () => {
    expect(
      configOf({ SOVRIUM_INSTALL_METHOD: 'desktop', SOVRIUM_COMPUTER_ACCESS: 'Off' }).access
    ).toBe('off')
    expect(configOf({ SOVRIUM_COMPUTER_ACCESS: 'ON' }).access).toBe('on')
    expect(configOf({ SOVRIUM_COMPUTER_ACCESS: 'ON' }).accessDefaulted).toBe(false)
  })

  test('reads a blank switch as unset', () => {
    expect(configOf({ SOVRIUM_COMPUTER_ACCESS: '  ' }).access).toBe('off')
    expect(configOf({ SOVRIUM_COMPUTER_ACCESS: '' }).accessDefaulted).toBe(true)
  })

  test('refuses a switch other than on, off or blank, naming the variable, the value and the choices', () => {
    const refusal = computerEnvRefusal({ SOVRIUM_COMPUTER_ACCESS: 'enabled' })
    expect(refusal).toContain('SOVRIUM_COMPUTER_ACCESS')
    expect(refusal).toContain('enabled')
    expect(refusal).toMatch(/\bon\b/)
    expect(refusal).toMatch(/\boff\b/)
  })

  test('reads the keep-awake cap as a positive whole number of milliseconds', () => {
    expect(configOf({ SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: '3600000' }).keepAwakeMaxMs).toBe(
      3_600_000
    )
    for (const value of ['four hours', '0', '1.5', '-5', '9999999999999']) {
      expect(computerEnvRefusal({ SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: value })).toContain(
        'SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS'
      )
    }
  })

  test('keeps the test seam as written, for its reader to judge', () => {
    expect(configOf({ SOVRIUM_TEST_COMPUTER_HOST: '/tmp/seam' }).testHostDir).toBe('/tmp/seam')
    expect(configOf({}).testHostDir).toBeUndefined()
    expect(isAbsoluteTestHostDir('/tmp/seam')).toBe(true)
    expect(isAbsoluteTestHostDir('seam')).toBe(false)
  })
})

describe('computerAccessRefusal', () => {
  test('refuses every operation with the family off, saying how it is turned on', () => {
    const server = computerAccessRefusal(configOf({}), 'engine')
    expect(server?.code).toBe('computer_unavailable')
    expect(server?.detail).toContain('SOVRIUM_COMPUTER_ACCESS=on')
    const switchedOff = computerAccessRefusal(
      configOf({ SOVRIUM_INSTALL_METHOD: 'desktop', SOVRIUM_COMPUTER_ACCESS: 'off' }),
      'desktop'
    )
    expect(switchedOff?.code).toBe('computer_unavailable')
    expect(switchedOff?.detail).toContain("Sovrium's settings, under Your computer")
  })

  test('refuses a desktop operation without the desktop app, and lets the engine act', () => {
    const on = configOf({ SOVRIUM_COMPUTER_ACCESS: 'on' })
    expect(computerAccessRefusal(on, 'desktop')?.code).toBe('computer_unsupported')
    expect(computerAccessRefusal(on, 'engine')).toBeUndefined()
    expect(
      computerAccessRefusal(configOf({ SOVRIUM_INSTALL_METHOD: 'desktop' }), 'desktop')
    ).toBeUndefined()
  })
})

describe('COMPUTER_FOLDER_NAME', () => {
  test('accepts lower-kebab names of 1 to 63 characters', () => {
    expect(COMPUTER_FOLDER_NAME.test('invoices')).toBe(true)
    expect(COMPUTER_FOLDER_NAME.test(`a${'b'.repeat(62)}`)).toBe(true)
  })

  test('refuses another shape', () => {
    expect(COMPUTER_FOLDER_NAME.test('Invoices')).toBe(false)
    expect(COMPUTER_FOLDER_NAME.test('1scans')).toBe(false)
    expect(COMPUTER_FOLDER_NAME.test(`a${'b'.repeat(63)}`)).toBe(false)
  })
})

describe('the folder variables', () => {
  const data = { SOVRIUM_DATA_DIR: '/srv/atelier/.sovrium' }

  test('bind each folder on a server, by its name', () => {
    const config = configOf({
      ...data,
      SOVRIUM_COMPUTER_FOLDER_RECEIPTS: '/srv/scans/receipts',
      SOVRIUM_COMPUTER_FOLDER_BANK_STATEMENTS: '/srv/bank/',
      SOVRIUM_COMPUTER_FOLDER_EMPTY: ' ',
    })
    expect([...config.folders]).toEqual([
      ['bank-statements', '/srv/bank'],
      ['receipts', '/srv/scans/receipts'],
    ])
    expect(computerFolderVariable('bank-statements')).toBe(
      'SOVRIUM_COMPUTER_FOLDER_BANK_STATEMENTS'
    )
  })

  test('refuse the boot on a relative path, the root or an overlap with the data folder, naming the variable', () => {
    for (const place of ['scans/receipts', '/', '/srv/atelier/.sovrium/receipts', '/srv/atelier']) {
      const refusal = computerEnvRefusal({ ...data, SOVRIUM_COMPUTER_FOLDER_RECEIPTS: place })
      expect([place, refusal]).toEqual([
        place,
        expect.stringContaining('SOVRIUM_COMPUTER_FOLDER_RECEIPTS'),
      ])
    }
  })

  test('are ignored under the desktop app, each listed to be warned about once', () => {
    const config = configOf({
      SOVRIUM_INSTALL_METHOD: 'desktop',
      SOVRIUM_COMPUTER_FOLDER_RECEIPTS: 'not even absolute',
    })
    expect(config.folders.size).toBe(0)
    expect(config.ignoredFolderVariables).toEqual(['SOVRIUM_COMPUTER_FOLDER_RECEIPTS'])
  })
})

describe('computerGrantRefusal', () => {
  const machine = {
    home: '/Users/camille',
    dataDir: '/Users/camille/Atelier/.sovrium',
    projectDir: '/Users/camille/Atelier',
    platform: 'darwin',
  }

  test('keeps a folder of the person', () => {
    expect(computerGrantRefusal('/Users/camille/Documents/Receipts', machine)).toBeUndefined()
    expect(computerGrantRefusal('/private/var/folders/x/T/receipts', machine)).toBeUndefined()
  })

  test('drops the disk, the home folder or one holding it, a system folder, and the app folders', () => {
    for (const place of [
      '/',
      '/Users/camille',
      '/Users',
      '/System',
      '/usr/local/share',
      '/Users/camille/Atelier',
      '/Users/camille/Atelier/.sovrium/exports',
    ]) {
      expect([place, typeof computerGrantRefusal(place, machine)]).toEqual([place, 'string'])
    }
  })
})

describe('computerServerBindingRefusal', () => {
  test('keeps a folder apart from the disk root and the data folder', () => {
    expect(computerServerBindingRefusal('/srv/inbox', '/srv/app/data')).toBeUndefined()
  })

  test('refuses the disk, the data folder, a folder inside it, and one holding it', () => {
    for (const place of ['/', '/srv/app/data', '/srv/app/data/exports', '/srv/app']) {
      expect([place, typeof computerServerBindingRefusal(place, '/srv/app/data')]).toEqual([
        place,
        'string',
      ])
    }
  })
})
