/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { browserInstall, nextRole, parseSetupArgs } from './setup'

describe('parseSetupArgs', () => {
  test('no argument keeps the declared role', () => {
    expect(parseSetupArgs([])).toEqual({ role: undefined })
  })

  test('both spellings of --role', () => {
    expect(parseSetupArgs(['--role', 'maintainer'])).toEqual({ role: 'maintainer' })
    expect(parseSetupArgs(['--role=contributor'])).toEqual({ role: 'contributor' })
  })

  test('anything else is refused, never guessed', () => {
    for (const argv of [
      ['--role'],
      ['--role', 'admin'],
      ['--force'],
      ['--role', 'maintainer', 'x'],
    ])
      expect(parseSetupArgs(argv)).toHaveProperty('error')
    expect(parseSetupArgs(['-h'])).toBe('help')
  })
})

describe('nextRole', () => {
  const absent = { role: 'contributor', source: 'absent' } as const
  const malformed = { role: 'contributor', source: 'malformed' } as const
  const declared = { role: 'maintainer', source: 'declared' } as const

  test('absent or malformed becomes a declared contributor', () => {
    expect(nextRole(absent, undefined)).toEqual({ role: 'contributor', write: true })
    expect(nextRole(malformed, undefined)).toEqual({ role: 'contributor', write: true })
  })

  test('a declared role survives a second run', () => {
    expect(nextRole(declared, undefined)).toEqual({ role: 'maintainer', write: false })
    expect(nextRole(declared, 'contributor')).toEqual({ role: 'contributor', write: true })
  })
})

test('the browser: system libraries only where no password is needed', () => {
  expect(browserInstall('linux', 0)).toContain('--with-deps')
  expect(browserInstall('linux', 1000)).not.toContain('--with-deps')
  expect(browserInstall('darwin', 501)).toEqual(['bunx', 'playwright', 'install', 'chromium'])
})
