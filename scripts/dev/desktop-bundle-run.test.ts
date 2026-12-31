/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  bundleKind,
  controlFiles,
  defaultExe,
  parseBundleRunArgs,
  positiveControlProblem,
  tierSpecs,
} from './desktop-bundle-run'

describe('parseBundleRunArgs', () => {
  test('a bare run asks for nothing but the run', () => {
    expect(parseBundleRunArgs([])).toEqual({
      build: false,
      buildOnly: false,
      show: false,
      allowStale: false,
      exe: undefined,
      specs: [],
      passthrough: [],
    })
  })

  test('drops the leading `--` that `bun run x -- …` passes, and splits specs from Playwright flags', () => {
    const args = parseBundleRunArgs([
      '--',
      'specs/desktop/bundle/panel-rail.spec.ts',
      '--grep',
      'APP-X-001',
    ])
    expect(args.specs).toEqual(['specs/desktop/bundle/panel-rail.spec.ts'])
    expect(args.passthrough).toEqual(['--grep', 'APP-X-001'])
  })

  test('--build-only implies a build; --exe takes its value out of the passthrough', () => {
    const args = parseBundleRunArgs(['--build-only', '--show', '--exe', '/a/b', '--allow-stale'])
    expect(args.build).toBe(true)
    expect(args.buildOnly).toBe(true)
    expect(args.show).toBe(true)
    expect(args.allowStale).toBe(true)
    expect(args.exe).toBe('/a/b')
    expect(args.passthrough).toEqual([])
  })
})

describe('the scripted bundle per OS', () => {
  test('macOS runs the shell inside the scripted .app', () => {
    expect(defaultExe('darwin', '/t')).toBe(
      '/t/bundle/macos/Sovrium Scripted.app/Contents/MacOS/sovrium-desktop'
    )
    expect(bundleKind('darwin')).toBe('app')
  })

  test('Linux runs the AppImage it finds, or none', () => {
    const target = mkdtempSync(join(tmpdir(), 'sovrium-bundle-run-'))
    expect(defaultExe('linux', target)).toBeUndefined()
    mkdirSync(join(target, 'bundle', 'appimage'), { recursive: true })
    writeFileSync(join(target, 'bundle', 'appimage', 'Sovrium Scripted_0.50.0_amd64.AppImage'), '')
    expect(defaultExe('linux', target)).toBe(
      join(target, 'bundle', 'appimage', 'Sovrium Scripted_0.50.0_amd64.AppImage')
    )
    expect(bundleKind('linux')).toBe('appimage')
  })

  test('Windows runs the built executable, with no installer', () => {
    expect(defaultExe('win32', '/t')).toBe(join('/t', 'sovrium-desktop.exe'))
    expect(bundleKind('win32')).toBeUndefined()
  })

  test('another OS has no scripted bundle', () => {
    expect(defaultExe('freebsd', '/t')).toBeUndefined()
  })
})

describe('tierSpecs', () => {
  test('lists the spec files of the tier only, sorted, repo-relative', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-bundle-specs-'))
    writeFileSync(join(dir, 'b.spec.ts'), '')
    writeFileSync(join(dir, 'a.spec.ts'), '')
    writeFileSync(join(dir, 'notes.md'), '')
    const specs = tierSpecs(dir)
    expect(specs).toHaveLength(2)
    expect(specs[0]?.endsWith('a.spec.ts')).toBe(true)
    expect(specs[1]?.endsWith('b.spec.ts')).toBe(true)
  })

  test('a missing folder lists nothing rather than throwing', () => {
    expect(tierSpecs(join(tmpdir(), 'no-such-folder-for-bundle-specs'))).toEqual([])
  })
})

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('the positive control of the shipped-artefact scan', () => {
  test('passes only when the scan finds every scripted mark and refuses the executable', () => {
    const exe = {
      path: '/t/sovrium-desktop',
      bytes: bytes('\0SOVRIUM_DESKTOP_SCRIPT_DIR\0__sovriumScripted\0'),
    }
    const plist = { path: '/t/Info.plist', bytes: bytes('com.sovrium.desktop.scripted') }
    expect(positiveControlProblem([exe, plist])).toBeUndefined()
  })

  test('fails when a mark is missing, as on a shipped build', () => {
    const shipped = { path: '/t/sovrium-desktop', bytes: bytes('com.sovrium.desktop\0') }
    expect(positiveControlProblem([shipped])).toContain('does not recognise')
    const partial = { path: '/t/sovrium-desktop', bytes: bytes('SOVRIUM_DESKTOP_SCRIPT_DIR') }
    expect(positiveControlProblem([partial])).toContain('__sovriumScripted')
  })

  test('fails when there is nothing to scan', () => {
    expect(positiveControlProblem([])).toContain('no file')
  })

  test('scans the bundle on macOS and the built executable elsewhere', () => {
    expect(controlFiles('darwin', '/t')).toEqual([
      '/t/bundle/macos/Sovrium Scripted.app/Contents/MacOS/sovrium-desktop',
      '/t/bundle/macos/Sovrium Scripted.app/Contents/Info.plist',
    ])
    expect(controlFiles('linux', '/t')).toEqual(['/t/sovrium-desktop'])
    expect(controlFiles('win32', '/t')).toEqual(['/t/sovrium-desktop.exe'])
  })
})
