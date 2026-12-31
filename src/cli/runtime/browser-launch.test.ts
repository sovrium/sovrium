/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { browserCommandFor, isHeadless, platformOpenerFor } from './browser-launch'

const noFiles = (): boolean => false
const docker = (path: string): boolean => path === '/.dockerenv'

describe('isHeadless', () => {
  test('a desktop with no signal has a browser', () => {
    expect(isHeadless({}, 'darwin', noFiles)).toBe(false)
    expect(isHeadless({ DISPLAY: ':0' }, 'linux', noFiles)).toBe(false)
    expect(isHeadless({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux', noFiles)).toBe(false)
  })

  test('SSH is headless, even with BROWSER naming a command', () => {
    expect(
      isHeadless({ SSH_CONNECTION: '203.0.113.24 51544 198.51.100.7 22' }, 'darwin', noFiles)
    ).toBe(true)
    expect(isHeadless({ SSH_TTY: '/dev/ttys001', BROWSER: 'firefox' }, 'darwin', noFiles)).toBe(
      true
    )
  })

  test('an empty SSH variable counts as unset', () => {
    expect(isHeadless({ SSH_CONNECTION: '', SSH_CLIENT: '', SSH_TTY: '' }, 'darwin', noFiles)).toBe(
      false
    )
  })

  test('BROWSER=none is headless', () => {
    expect(isHeadless({ BROWSER: 'none' }, 'darwin', noFiles)).toBe(true)
  })

  test('Linux without a display, a container, Kubernetes and CI are headless when BROWSER is unset', () => {
    expect(isHeadless({}, 'linux', noFiles)).toBe(true)
    expect(isHeadless({}, 'darwin', docker)).toBe(true)
    expect(isHeadless({}, 'darwin', (path) => path === '/run/.containerenv')).toBe(true)
    expect(isHeadless({ KUBERNETES_SERVICE_HOST: '10.0.0.1' }, 'darwin', noFiles)).toBe(true)
    expect(isHeadless({ CI: 'true' }, 'darwin', noFiles)).toBe(true)
    expect(isHeadless({ CI: '' }, 'darwin', noFiles)).toBe(false)
  })

  test('a BROWSER naming a command overrides every signal but SSH', () => {
    expect(isHeadless({ BROWSER: 'firefox' }, 'linux', noFiles)).toBe(false)
    expect(isHeadless({ BROWSER: 'firefox', CI: 'true' }, 'darwin', docker)).toBe(false)
  })
})

describe('browserCommandFor', () => {
  const page = 'https://cloud.example.com/device?user_code=WDJBMJHT'

  test('names nothing when BROWSER is unset, empty or none', () => {
    expect(browserCommandFor(page, {}, 'linux')).toBeUndefined()
    expect(browserCommandFor(page, { BROWSER: '' }, 'linux')).toBeUndefined()
    expect(browserCommandFor(page, { BROWSER: 'none' }, 'linux')).toBeUndefined()
  })

  test('appends the page as the last argument', () => {
    expect(browserCommandFor(page, { BROWSER: 'firefox --new-tab' }, 'linux')).toEqual([
      'firefox',
      '--new-tab',
      page,
    ])
  })

  test('puts the page where %s stands', () => {
    expect(browserCommandFor(page, { BROWSER: 'open -a Safari %s' }, 'darwin')).toEqual([
      'open',
      '-a',
      'Safari',
      page,
    ])
  })

  test('uses the first entry of a colon-separated list, except on Windows', () => {
    expect(browserCommandFor(page, { BROWSER: 'firefox:chromium' }, 'linux')).toEqual([
      'firefox',
      page,
    ])
    expect(browserCommandFor(page, { BROWSER: 'C:\\\\Browser\\\\b.exe' }, 'win32')).toEqual([
      'C:\\\\Browser\\\\b.exe',
      page,
    ])
  })

  test('inserts the page as it is, even when it holds a replacement pattern', () => {
    const odd = "https://cloud.example.com/device?user_code=A$&B$'C"
    expect(browserCommandFor(odd, { BROWSER: 'firefox %s' }, 'linux')).toEqual(['firefox', odd])
  })
})

describe('platformOpenerFor', () => {
  test('never hands the page to a shell on Windows', () => {
    const page = 'https://cloud.example.com/device?user_code=X&calc.exe|whoami'
    const [command, ...args] = platformOpenerFor(page, 'win32')
    expect(command).not.toBe('cmd')
    expect(args.at(-1)).toBe(page)
  })

  test('uses open on macOS and xdg-open elsewhere', () => {
    expect(platformOpenerFor('https://a.example', 'darwin')).toEqual(['open', 'https://a.example'])
    expect(platformOpenerFor('https://a.example', 'linux')).toEqual([
      'xdg-open',
      'https://a.example',
    ])
  })
})
