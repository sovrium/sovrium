/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  browserArtifactRetentionDays,
  browserBootRefusal,
  browserUnavailableMessage,
  DEFAULT_BROWSER_HOLD_MAX_MS,
  isDesktopEnv,
  parseBrowserEnv,
  type BrowserConfig,
} from './browser'
import { parseRendererEnv, type RendererConfig } from './renderer'

const configOf = (env: Record<string, string | undefined>): BrowserConfig => {
  const parsed = parseBrowserEnv(env)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.config
}

const rendererOf = (env: Record<string, string | undefined>): RendererConfig => {
  const parsed = parseRendererEnv(env)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.config
}

describe('parseBrowserEnv', () => {
  test('is off on a server when nothing is set', () => {
    const config = configOf({})
    expect(config.provider).toBe('off')
    expect(config.providerDefaulted).toBe(true)
    expect(config.backend).toBe('auto')
    expect(config.holdMaxMs).toBe(DEFAULT_BROWSER_HOLD_MAX_MS)
  })

  test('is on in the desktop app when nothing is set', () => {
    expect(configOf({ SOVRIUM_INSTALL_METHOD: 'desktop' }).provider).toBe('webview')
  })

  test('reads every variable', () => {
    const config = configOf({
      BROWSER_PROVIDER: 'webview',
      BROWSER_BACKEND: 'chrome',
      BROWSER_CHROME_PATH: '/usr/bin/chromium',
      BROWSER_STEP_TIMEOUT_MS: '2000',
      BROWSER_RUN_TIMEOUT_MS: '60000',
      BROWSER_CONCURRENCY: '1',
      BROWSER_HOLD_MAX_MS: '30000',
      BROWSER_ARTIFACT_RETENTION_DAYS: '7',
      BROWSER_NO_SANDBOX: '1',
    })
    expect(config).toMatchObject({
      provider: 'webview',
      backend: 'chrome',
      chromePath: '/usr/bin/chromium',
      stepTimeoutMs: 2000,
      runTimeoutMs: 60_000,
      holdMaxMs: 30_000,
      artifactRetentionDays: 7,
      noSandbox: true,
    })
  })

  test('refuses an unknown provider by name', () => {
    const parsed = parseBrowserEnv({ BROWSER_PROVIDER: 'playwright' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('BROWSER_PROVIDER=playwright')
  })

  test('refuses a non-numeric timeout', () => {
    expect(parseBrowserEnv({ BROWSER_STEP_TIMEOUT_MS: 'soon' }).ok).toBe(false)
  })
})

describe('isDesktopEnv', () => {
  test('reads only the desktop marker', () => {
    expect(isDesktopEnv({ SOVRIUM_INSTALL_METHOD: 'desktop' })).toBe(true)
    expect(isDesktopEnv({ SOVRIUM_INSTALL_METHOD: 'docker' })).toBe(false)
    expect(isDesktopEnv({})).toBe(false)
  })
})

describe('browserBootRefusal', () => {
  const on = { BROWSER_PROVIDER: 'webview' }

  test('checks nothing when the browser is off', () => {
    const config = configOf({ BROWSER_BACKEND: 'webkit' })
    expect(browserBootRefusal({ config, renderer: undefined, platform: 'linux' })).toBeUndefined()
  })

  test('refuses WebKit outside the desktop app', () => {
    const config = configOf({ ...on, BROWSER_BACKEND: 'webkit' })
    const refusal = browserBootRefusal({ config, renderer: undefined, platform: 'darwin' })
    expect(refusal).toContain('browser_backend_refused')
    expect(refusal).toContain('BROWSER_BACKEND')
  })

  test('allows WebKit in the desktop app on macOS only', () => {
    const config = configOf({ ...on, BROWSER_BACKEND: 'webkit', SOVRIUM_INSTALL_METHOD: 'desktop' })
    expect(browserBootRefusal({ config, renderer: undefined, platform: 'darwin' })).toBeUndefined()
    expect(browserBootRefusal({ config, renderer: undefined, platform: 'win32' })).toContain(
      'browser_backend_refused'
    )
  })

  test('refuses a path and an address together', () => {
    const config = configOf({
      ...on,
      BROWSER_CHROME_PATH: '/c',
      BROWSER_CDP_URL: 'http://127.0.0.1:9222',
    })
    const refusal = browserBootRefusal({ config, renderer: undefined, platform: 'linux' })
    expect(refusal).toContain('browser_config_conflict')
    expect(refusal).toContain('BROWSER_CHROME_PATH')
    expect(refusal).toContain('BROWSER_CDP_URL')
  })

  test('refuses more than one session at a time on Chrome', () => {
    const config = configOf({ ...on, BROWSER_CONCURRENCY: '2' })
    expect(browserBootRefusal({ config, renderer: undefined, platform: 'linux' })).toContain(
      'BROWSER_CONCURRENCY'
    )
  })

  test('refuses a path that differs from the renderer', () => {
    const config = configOf({ ...on, BROWSER_CHROME_PATH: '/a' })
    const renderer = rendererOf({ RENDERER_PROVIDER: 'webview', RENDERER_CHROME_PATH: '/b' })
    const refusal = browserBootRefusal({ config, renderer, platform: 'linux' })
    expect(refusal).toContain('RENDERER_CHROME_PATH')
  })

  test('refuses an address that differs from the renderer', () => {
    const config = configOf({ ...on, BROWSER_CDP_URL: 'http://127.0.0.1:9222' })
    const renderer = rendererOf({ RENDERER_CDP_URL: 'http://127.0.0.1:9333' })
    expect(browserBootRefusal({ config, renderer, platform: 'linux' })).toContain(
      'RENDERER_CDP_URL'
    )
  })

  test('refuses sandboxes that disagree while both use Chrome', () => {
    const config = configOf({ ...on, BROWSER_NO_SANDBOX: '1' })
    const renderer = rendererOf({ RENDERER_PROVIDER: 'webview' })
    const refusal = browserBootRefusal({ config, renderer, platform: 'linux' })
    expect(refusal).toContain('BROWSER_NO_SANDBOX')
    expect(refusal).toContain('RENDERER_NO_SANDBOX')
    const gotenberg = rendererOf({ RENDERER_PROVIDER: 'gotenberg' })
    expect(browserBootRefusal({ config, renderer: gotenberg, platform: 'linux' })).toBeUndefined()
  })

  test('accepts the same path for both', () => {
    const config = configOf({ ...on, BROWSER_CHROME_PATH: '/a' })
    const renderer = rendererOf({ RENDERER_PROVIDER: 'webview', RENDERER_CHROME_PATH: '/a' })
    expect(browserBootRefusal({ config, renderer, platform: 'linux' })).toBeUndefined()
  })
})

describe('browserUnavailableMessage', () => {
  test('names BROWSER_PROVIDER whether it was unset or off', () => {
    expect(browserUnavailableMessage(configOf({}))).toContain('BROWSER_PROVIDER')
    expect(browserUnavailableMessage(configOf({ BROWSER_PROVIDER: 'off' }))).toContain(
      'BROWSER_PROVIDER=off'
    )
  })
})

describe('browserArtifactRetentionDays', () => {
  test('reads the variable, and falls back to 30 days when it is unset or invalid', () => {
    expect(browserArtifactRetentionDays({ BROWSER_ARTIFACT_RETENTION_DAYS: '7' })).toBe(7)
    expect(browserArtifactRetentionDays({})).toBe(30)
    expect(browserArtifactRetentionDays({ BROWSER_ARTIFACT_RETENTION_DAYS: 'soon' })).toBe(30)
  })
})
