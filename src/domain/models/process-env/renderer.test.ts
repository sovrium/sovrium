/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_RENDERER_CONCURRENCY,
  DEFAULT_RENDERER_MAX_OUTPUT_BYTES,
  DEFAULT_RENDERER_MAX_PAGES,
  DEFAULT_RENDERER_TIMEOUT_MS,
  parseRendererEnv,
  renderLimitRefusal,
  type RendererConfig,
} from './renderer'

const configOf = (env: Record<string, string>): RendererConfig => {
  const parsed = parseRendererEnv(env)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.config
}

describe('parseRendererEnv', () => {
  test('an empty env leaves the provider to auto-detection and applies every default', () => {
    expect(configOf({})).toEqual({
      provider: undefined,
      timeoutMs: DEFAULT_RENDERER_TIMEOUT_MS,
      maxPages: DEFAULT_RENDERER_MAX_PAGES,
      maxOutputBytes: DEFAULT_RENDERER_MAX_OUTPUT_BYTES,
      concurrency: DEFAULT_RENDERER_CONCURRENCY,
    })
  })

  test('the signed defaults', () => {
    expect(DEFAULT_RENDERER_TIMEOUT_MS).toBe(30_000)
    expect(DEFAULT_RENDERER_MAX_PAGES).toBe(200)
    expect(DEFAULT_RENDERER_MAX_OUTPUT_BYTES).toBe(50 * 1024 * 1024)
    expect(DEFAULT_RENDERER_CONCURRENCY).toBe(2)
  })

  test('reads every variable, blanks as unset', () => {
    const config = configOf({
      RENDERER_PROVIDER: 'webview',
      RENDERER_CHROME_PATH: '/usr/bin/chromium',
      RENDERER_CDP_URL: '  ',
      RENDERER_TIMEOUT_MS: '1',
      RENDERER_MAX_PAGES: '2',
      RENDERER_MAX_OUTPUT_BYTES: '1024',
      RENDERER_CONCURRENCY: '4',
    })
    expect(config).toEqual({
      provider: 'webview',
      chromePath: '/usr/bin/chromium',
      timeoutMs: 1,
      maxPages: 2,
      maxOutputBytes: 1024,
      concurrency: 4,
    })
  })

  test('RENDERER_URL falls back to OFFICE_URL and loses its trailing slash', () => {
    expect(configOf({ OFFICE_URL: 'http://office:3000/' }).gotenbergUrl).toBe('http://office:3000')
    expect(
      configOf({ RENDERER_URL: 'http://render:3000', OFFICE_URL: 'http://office:3000' })
        .gotenbergUrl
    ).toBe('http://render:3000')
  })

  test('accepts an http and a ws DevTools address', () => {
    expect(configOf({ RENDERER_CDP_URL: 'http://renderer:9222' }).cdpUrl).toBe(
      'http://renderer:9222'
    )
    expect(configOf({ RENDERER_CDP_URL: 'ws://127.0.0.1:9222/devtools/browser/x' }).cdpUrl).toBe(
      'ws://127.0.0.1:9222/devtools/browser/x'
    )
  })

  test('refuses an unknown provider, naming the supported ones', () => {
    const parsed = parseRendererEnv({ RENDERER_PROVIDER: 'wkhtmltopdf' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('webview, puppeteer, gotenberg, off')
  })

  test('refuses non-integer limits and a non-URL address', () => {
    expect(parseRendererEnv({ RENDERER_TIMEOUT_MS: '30s' }).ok).toBe(false)
    expect(parseRendererEnv({ RENDERER_MAX_PAGES: '0' }).ok).toBe(false)
    expect(parseRendererEnv({ RENDERER_CONCURRENCY: '1.5' }).ok).toBe(false)
    expect(parseRendererEnv({ RENDERER_CDP_URL: 'renderer:9222' }).ok).toBe(false)
    expect(parseRendererEnv({ RENDERER_TIMEOUT_MS: '2147483648' }).ok).toBe(false)
  })

  test('refuses a spawn path and a connect address together', () => {
    const parsed = parseRendererEnv({
      RENDERER_CHROME_PATH: '/usr/bin/chromium',
      RENDERER_CDP_URL: 'http://renderer:9222',
    })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('not both')
  })

  test('RENDERER_NO_SANDBOX turns the sandbox off only when set to a true value', () => {
    expect(configOf({ RENDERER_NO_SANDBOX: '1' }).noSandbox).toBe(true)
    expect(configOf({ RENDERER_NO_SANDBOX: 'true' }).noSandbox).toBe(true)
    expect(configOf({ RENDERER_NO_SANDBOX: '0' }).noSandbox).toBeUndefined()
    expect(configOf({ RENDERER_NO_SANDBOX: 'false' }).noSandbox).toBeUndefined()
    expect(configOf({ RENDERER_NO_SANDBOX: ' ' }).noSandbox).toBeUndefined()
    const parsed = parseRendererEnv({ RENDERER_NO_SANDBOX: 'yes' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('RENDERER_NO_SANDBOX')
  })
})

describe('renderLimitRefusal', () => {
  const limits = { maxPages: 2, maxOutputBytes: 100 }

  test('passes an output within both limits', () => {
    expect(renderLimitRefusal(limits, { bytes: 100, pages: 2 })).toBeUndefined()
    expect(renderLimitRefusal(limits, { bytes: 10 })).toBeUndefined()
  })

  test('names RENDERER_MAX_PAGES for too many pages', () => {
    expect(renderLimitRefusal(limits, { bytes: 10, pages: 3 })).toContain('RENDERER_MAX_PAGES')
  })

  test('names RENDERER_MAX_OUTPUT_BYTES for too many bytes', () => {
    expect(renderLimitRefusal(limits, { bytes: 101 })).toContain('RENDERER_MAX_OUTPUT_BYTES')
  })
})
