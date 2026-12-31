/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { chromeCandidates, detectChromePath } from './renderer-chrome-detect'

describe('chromeCandidates', () => {
  test('macOS looks in /Applications then ~/Applications, Chrome first, and never WebKit', () => {
    const candidates = chromeCandidates('darwin', { HOME: '/Users/ada' })
    expect(candidates[0]).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    expect(candidates).toContain('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
    expect(candidates).toContain(
      '/Users/ada/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    )
    expect(candidates.some((path) => path.includes('Safari'))).toBe(false)
  })

  test('Windows looks under each program-files root, for Chrome and Edge', () => {
    const candidates = chromeCandidates('win32', {
      ProgramFiles: 'C:\\Program Files',
      'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      LOCALAPPDATA: '',
    })
    expect(candidates).toContain('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
    expect(candidates).toContain(
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    )
    expect(candidates.every((path) => path.startsWith('C:\\'))).toBe(true)
  })

  test('Linux looks in the usual binary paths, headless shell included', () => {
    const candidates = chromeCandidates('linux', {})
    expect(candidates).toContain('/usr/bin/chromium')
    expect(candidates).toContain('/usr/bin/chrome-headless-shell')
  })

  test('BUN_CHROME_PATH comes first on every OS', () => {
    expect(chromeCandidates('linux', { BUN_CHROME_PATH: '/opt/chrome' })[0]).toBe('/opt/chrome')
  })
})

describe('detectChromePath', () => {
  test('returns the first candidate that exists', () => {
    expect(detectChromePath('linux', {}, (path) => path === '/usr/bin/chromium')).toBe(
      '/usr/bin/chromium'
    )
  })

  test('is undefined when no browser is installed', () => {
    expect(detectChromePath('darwin', { HOME: '/Users/ada' }, () => false)).toBeUndefined()
  })
})
