/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  parseDevNoticeEnvConfig,
  isDevModeEnabled,
  hasDevCredentials,
  resolveDevName,
  isDevPublicEnabled,
} from './dev-notice'

describe('parseDevNoticeEnvConfig', () => {
  test('reads the five SOVRIUM_DEV_* vars from an env snapshot', () => {
    const config = parseDevNoticeEnvConfig({
      SOVRIUM_DEV_MODE: 'on',
      SOVRIUM_DEV_NAME: 'CRM',
      SOVRIUM_DEV_URL: 'https://sovrium.com/en/docs',
      SOVRIUM_DEV_EMAIL: 'admin@crm.local',
      SOVRIUM_DEV_PASSWORD: 'demo',
    })

    expect(config.mode).toBe('on')
    expect(config.name).toBe('CRM')
    expect(config.url).toBe('https://sovrium.com/en/docs')
    expect(config.email).toBe('admin@crm.local')
    expect(config.password).toBe('demo')
  })

  test('does not read the retired SOVRIUM_DEMO_* names', () => {
    const config = parseDevNoticeEnvConfig({
      SOVRIUM_DEMO_NOTICE: 'on',
      SOVRIUM_DEMO_NAME: 'CRM',
      SOVRIUM_DEMO_URL: 'https://sovrium.com/en/docs',
      SOVRIUM_DEMO_EMAIL: 'admin@crm.local',
      SOVRIUM_DEMO_PASSWORD: 'demo',
    })

    expect(isDevModeEnabled(config)).toBe(false)
    expect(config.name).toBeUndefined()
    expect(config.url).toBeUndefined()
    expect(hasDevCredentials(config)).toBe(false)
  })

  test('leaves every field undefined for an empty environment', () => {
    const config = parseDevNoticeEnvConfig({})

    expect(config.mode).toBeUndefined()
    expect(config.name).toBeUndefined()
    expect(config.url).toBeUndefined()
    expect(config.email).toBeUndefined()
    expect(config.password).toBeUndefined()
  })

  test('never sources credentials from the real AUTH_ADMIN_* bootstrap vars', () => {
    // Security boundary: an operator who enables the notice on an instance that
    // also bootstraps a real admin must not leak that admin's password.
    const config = parseDevNoticeEnvConfig({
      SOVRIUM_DEV_MODE: 'on',
      AUTH_ADMIN_EMAIL: 'real-admin@production.example',
      AUTH_ADMIN_PASSWORD: 'CorrectHorseBatteryStaple!',
    })

    expect(config.email).toBeUndefined()
    expect(config.password).toBeUndefined()
    expect(hasDevCredentials(config)).toBe(false)
  })
})

describe('isDevModeEnabled', () => {
  test('is off by default — opt-in polarity, the inverse of the badge', () => {
    expect(isDevModeEnabled(parseDevNoticeEnvConfig({}))).toBe(false)
  })

  test('is on for the accepted enabling values, case- and whitespace-insensitive', () => {
    for (const value of ['on', 'ON', '  on  ', 'true', 'TRUE', '1', 'yes']) {
      expect(isDevModeEnabled(parseDevNoticeEnvConfig({ SOVRIUM_DEV_MODE: value }))).toBe(true)
    }
  })

  test('treats the empty string as off so a leaked parent-shell value can be neutralized', () => {
    // The E2E harness inherits every SOVRIUM_* var from the parent shell into
    // the spawned test server. Specs asserting absence pass '' to override.
    expect(isDevModeEnabled(parseDevNoticeEnvConfig({ SOVRIUM_DEV_MODE: '' }))).toBe(false)
    expect(isDevModeEnabled(parseDevNoticeEnvConfig({ SOVRIUM_DEV_MODE: '   ' }))).toBe(false)
  })

  test('treats unrecognised values as off rather than guessing', () => {
    for (const value of ['off', 'false', '0', 'no', 'maybe']) {
      expect(isDevModeEnabled(parseDevNoticeEnvConfig({ SOVRIUM_DEV_MODE: value }))).toBe(false)
    }
  })

  test('is independent of the display vars — url/email/password alone never enable it', () => {
    const config = parseDevNoticeEnvConfig({
      SOVRIUM_DEV_URL: 'https://sovrium.com/en/docs',
      SOVRIUM_DEV_EMAIL: 'admin@crm.local',
      SOVRIUM_DEV_PASSWORD: 'demo',
    })

    expect(isDevModeEnabled(config)).toBe(false)
  })
})

describe('hasDevCredentials', () => {
  test('is true only when both email and password are present', () => {
    expect(
      hasDevCredentials(
        parseDevNoticeEnvConfig({
          SOVRIUM_DEV_EMAIL: 'admin@crm.local',
          SOVRIUM_DEV_PASSWORD: 'demo',
        })
      )
    ).toBe(true)
  })

  test('is false when the pair is absent — an app without auth', () => {
    // `sovrium dev` sets no pair for an app without auth, so the notice
    // degrades gracefully.
    expect(hasDevCredentials(parseDevNoticeEnvConfig({ SOVRIUM_DEV_MODE: 'on' }))).toBe(false)
  })

  test('is false for partial configuration rather than rendering half a block', () => {
    expect(
      hasDevCredentials(parseDevNoticeEnvConfig({ SOVRIUM_DEV_EMAIL: 'admin@crm.local' }))
    ).toBe(false)
    expect(hasDevCredentials(parseDevNoticeEnvConfig({ SOVRIUM_DEV_PASSWORD: 'demo' }))).toBe(false)
  })

  test('is false when either value is blank whitespace', () => {
    expect(
      hasDevCredentials(
        parseDevNoticeEnvConfig({
          SOVRIUM_DEV_EMAIL: 'admin@crm.local',
          SOVRIUM_DEV_PASSWORD: '   ',
        })
      )
    ).toBe(false)
  })
})

describe('resolveDevName', () => {
  test('returns the trimmed display name when SOVRIUM_DEV_NAME is set', () => {
    expect(resolveDevName(parseDevNoticeEnvConfig({ SOVRIUM_DEV_NAME: 'CRM' }))).toBe('CRM')
    expect(resolveDevName(parseDevNoticeEnvConfig({ SOVRIUM_DEV_NAME: '  CRM  ' }))).toBe('CRM')
  })

  test('is undefined when SOVRIUM_DEV_NAME is absent — the fallback title', () => {
    expect(resolveDevName(parseDevNoticeEnvConfig({}))).toBeUndefined()
  })

  test('treats the empty string as unset so a leaked parent-shell value can be neutralized', () => {
    // The fallback spec passes SOVRIUM_DEV_NAME: '' to override an
    // exported parent value — the same inheritance trap as SOVRIUM_DEV_MODE.
    expect(resolveDevName(parseDevNoticeEnvConfig({ SOVRIUM_DEV_NAME: '' }))).toBeUndefined()
    expect(resolveDevName(parseDevNoticeEnvConfig({ SOVRIUM_DEV_NAME: '   ' }))).toBeUndefined()
  })
})

describe('isDevPublicEnabled', () => {
  test('is on when dev mode is on and SOVRIUM_DEV_PUBLIC carries an enabling value', () => {
    for (const value of ['on', 'true', '1', 'yes', ' YES ']) {
      const config = parseDevNoticeEnvConfig({ SOVRIUM_DEV_MODE: 'on', SOVRIUM_DEV_PUBLIC: value })
      expect(isDevPublicEnabled(config)).toBe(true)
    }
  })

  test('is off when SOVRIUM_DEV_PUBLIC is unset, empty or unrecognised', () => {
    for (const value of [undefined, '', 'off', 'public']) {
      const config = parseDevNoticeEnvConfig({ SOVRIUM_DEV_MODE: 'on', SOVRIUM_DEV_PUBLIC: value })
      expect(isDevPublicEnabled(config)).toBe(false)
    }
  })

  test('is ignored without dev mode, so a production instance stays indexable', () => {
    expect(isDevPublicEnabled(parseDevNoticeEnvConfig({ SOVRIUM_DEV_PUBLIC: 'on' }))).toBe(false)
    expect(
      isDevPublicEnabled(
        parseDevNoticeEnvConfig({ SOVRIUM_DEV_MODE: '', SOVRIUM_DEV_PUBLIC: 'on' })
      )
    ).toBe(false)
  })
})
