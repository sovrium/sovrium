/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { asksForScriptedUi, configSignsWindows, scriptedSigningProblem } from './tauri-cli'

const BASE = JSON.stringify({ identifier: 'com.sovrium.desktop', bundle: { windows: {} } })
const readBase =
  (files: Readonly<Record<string, string>> = {}) =>
  (path: string): string => {
    if (path.endsWith('tauri.conf.json')) return BASE
    const hit = Object.entries(files).find(([name]) => path.endsWith(name))
    if (hit === undefined) throw new Error(`no file ${path}`)
    return hit[1]
  }

describe('asksForScriptedUi', () => {
  test('finds the feature on the CLI side, in every spelling', () => {
    expect(asksForScriptedUi(['build', '--features', 'scripted-ui'])).toBe(true)
    expect(asksForScriptedUi(['build', '-f', 'a,scripted-ui'])).toBe(true)
    expect(asksForScriptedUi(['build', '--features=scripted-ui'])).toBe(true)
  })

  test('finds the feature after the bare separator, where cargo reads it', () => {
    expect(asksForScriptedUi(['build', '--', '--features', 'scripted-ui'])).toBe(true)
    expect(asksForScriptedUi(['build', '--', '-F', 'scripted-ui'])).toBe(true)
    expect(asksForScriptedUi(['build', '--', '-Fscripted-ui'])).toBe(true)
    expect(asksForScriptedUi(['build', '--', '--features=sovrium-desktop/scripted-ui'])).toBe(true)
    expect(asksForScriptedUi(['build', '--', '--all-features'])).toBe(true)
  })

  test('is false for every other build', () => {
    expect(asksForScriptedUi(['build'])).toBe(false)
    expect(asksForScriptedUi(['build', '--features', 'other', '--', '--locked'])).toBe(false)
    expect(asksForScriptedUi(['build', '--', '--frozen'])).toBe(false)
  })
})

describe('configSignsWindows', () => {
  test('is true only for a Windows signing key with a value', () => {
    expect(configSignsWindows({ bundle: { windows: { signCommand: 'sign %1' } } })).toBe(true)
    expect(configSignsWindows({ bundle: { windows: { certificateThumbprint: 'AB' } } })).toBe(true)
    expect(configSignsWindows({ bundle: { windows: { certificateThumbprint: null } } })).toBe(false)
    expect(configSignsWindows({ bundle: { macOS: { signingIdentity: 'x' } } })).toBe(false)
    expect(configSignsWindows(undefined)).toBe(false)
  })
})

describe('scriptedSigningProblem', () => {
  const args = ['build', '--features', 'scripted-ui']

  test('lets an unsigned test build through', () => {
    expect(scriptedSigningProblem(args, {}, readBase())).toBeUndefined()
    expect(scriptedSigningProblem(args, { APPLE_SIGNING_IDENTITY: '-' }, readBase())).toBe(
      undefined
    )
  })

  test('refuses the Apple identity and the updater key', () => {
    expect(scriptedSigningProblem(args, { APPLE_SIGNING_IDENTITY: 'Dev ID' }, readBase())).toMatch(
      /real identity/
    )
    expect(scriptedSigningProblem(args, { TAURI_SIGNING_PRIVATE_KEY: 'k' }, readBase())).toMatch(
      /updater key/
    )
  })

  test('refuses the Windows signing environment', () => {
    expect(scriptedSigningProblem(args, { AZURE_CLIENT_ID: 'id' }, readBase())).toMatch(/Windows/)
  })

  test('refuses a Windows signing overlay, inline or in a file', () => {
    const inline = JSON.stringify({ bundle: { windows: { signCommand: 'trusted-signing %1' } } })
    expect(scriptedSigningProblem([...args, '--config', inline], {}, readBase())).toMatch(/Windows/)
    expect(
      scriptedSigningProblem(
        [...args, '--config', 'overlay.json'],
        {},
        readBase({ 'overlay.json': inline })
      )
    ).toMatch(/Windows/)
  })

  test('refuses a configuration it cannot read', () => {
    expect(scriptedSigningProblem([...args, '-c', 'missing.json'], {}, readBase())).toMatch(
      /could not/
    )
  })

  test('ignores a cargo configuration after the separator', () => {
    expect(
      scriptedSigningProblem([...args, '--', '--config', 'build.jobs=2'], {}, readBase())
    ).toBeUndefined()
  })
})
