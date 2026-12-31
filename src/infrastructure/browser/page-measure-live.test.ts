/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MEASURE_CSP,
  measureEngineOf,
  measureSandboxOff,
  offlineDocument,
} from './page-measure-live'

describe('the page measure', () => {
  test('declares its offline policy first in the head, before anything the page loads', () => {
    const html = offlineDocument(
      '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="../pages.css"></head><body></body></html>'
    )
    const policy = html.indexOf('Content-Security-Policy')
    expect(policy).toBeGreaterThan(html.indexOf('<head>'))
    expect(policy).toBeLessThan(html.indexOf('<link'))
  })

  test('declares the policy on a document without a head', () => {
    expect(offlineDocument('<p>x</p>')).toStartWith('<meta http-equiv="Content-Security-Policy"')
  })

  test('lets the page load nothing but its own files', () => {
    expect(MEASURE_CSP).toContain("default-src 'none'")
    expect(MEASURE_CSP).toContain("script-src 'none'")
    expect(MEASURE_CSP).not.toContain('https:')
    expect(MEASURE_CSP).not.toContain('*')
  })

  test('lays out on WebKit on macOS, and on a Chrome found by path elsewhere', () => {
    expect(measureEngineOf('darwin', {})).toBe('webkit')
    expect(measureEngineOf('linux', {}, (path) => path === '/usr/bin/chromium')).toEqual({
      chrome: '/usr/bin/chromium',
    })
    expect(
      measureEngineOf('linux', { BUN_CHROME_PATH: '/opt/shell' }, (path) => path === '/opt/shell')
    ).toEqual({ chrome: '/opt/shell' })
  })

  test('measures nothing on a machine without an engine', () => {
    expect(measureEngineOf('linux', {}, () => false)).toBeUndefined()
  })

  test("drops Chrome's sandbox when the renderer is told to, and keeps it otherwise", () => {
    expect(measureSandboxOff({ RENDERER_NO_SANDBOX: '1' }, 'linux', 1000)).toBe(true)
    expect(measureSandboxOff({ RENDERER_NO_SANDBOX: 'true' }, 'linux', 1000)).toBe(true)
    expect(measureSandboxOff({ RENDERER_NO_SANDBOX: '0' }, 'linux', 1000)).toBe(false)
    expect(measureSandboxOff({}, 'linux', 1000)).toBe(false)
    expect(measureSandboxOff({ RENDERER_NO_SANDBOX: 'yes' }, 'linux', 1000)).toBe(false)
  })

  test("drops Chrome's sandbox as root on Linux, where Chrome refuses it", () => {
    expect(measureSandboxOff({}, 'linux', 0)).toBe(true)
    expect(measureSandboxOff({}, 'win32', 0)).toBe(false)
  })
})
