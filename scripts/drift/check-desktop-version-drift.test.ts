/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Desktop Version Drift check.
 *
 * Two halves, and the second is the one that matters here.
 *
 * The EXTRACTORS are driven by strings rather than by the real tree, so each
 * anchor is exercised against the shapes that break it: a `version` under
 * `[dependencies]` rather than `[package]`, a `Cargo.lock` holding hundreds of
 * crates, a `tauri.conf.json` whose indirection has been replaced by a literal.
 *
 * The PRESENCE branch is tested against synthetic trees on disk, because it is
 * the branch that lets this gate pass on a tree with no `desktop/` in it and
 * therefore the branch a reader must be able to trust. Three states: absent
 * (pass, loudly), partial (fail), complete (compare).
 */

import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  DESKTOP_CARGO_LOCK,
  DESKTOP_CARGO_TOML,
  DESKTOP_PACKAGE_JSON,
  DESKTOP_TAURI_CONF,
  DESKTOP_VERSION_FILES,
  desktopScaffoldPresence,
  extractCargoLockVersion,
  extractCargoTomlVersion,
  extractPackageJsonVersion,
  extractTauriVersionIndirection,
  rewriteCargoLockVersion,
  rewriteCargoTomlVersion,
  rewriteJsonVersion,
  ROOT_PACKAGE_JSON,
  TAURI_VERSION_INDIRECTION,
} from '../lib/desktop-version'
import {
  CANARIES,
  evaluateDesktopVersionDrift,
  runDesktopVersionDrift,
} from './check-desktop-version-drift'

/** Every scratch directory this file creates, removed once its tests finish. */
const scratchDirs: string[] = []
const trackScratch = (dir: string): string => {
  scratchDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true })
})

const CARGO_TOML = `[package]
name = "sovrium-desktop"
version = "0.25.0"
edition = "2021"

[build-dependencies]
tauri-build = { version = "2.5.0", features = [] }

[dependencies]
tauri = { version = "2.9.0", features = [] }
`

const CARGO_LOCK = `version = 4

[[package]]
name = "serde"
version = "1.0.230"

[[package]]
name = "sovrium-desktop"
version = "0.25.0"
dependencies = [
 "tauri",
]

[[package]]
name = "tauri"
version = "2.9.0"
`

const TAURI_CONF = JSON.stringify(
  { productName: 'Sovrium', version: TAURI_VERSION_INDIRECTION, identifier: 'com.sovrium.desktop' },
  null,
  2
)

const writeTree = (files: Readonly<Record<string, string>>): string => {
  const root = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-desktop-version-')))
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const completeTree = (root = '0.25.0', desktop = '0.25.0', cargo = '0.25.0', lock = '0.25.0') => ({
  [ROOT_PACKAGE_JSON]: `{\n  "name": "sovrium",\n  "version": "${root}"\n}\n`,
  [DESKTOP_PACKAGE_JSON]: `{\n  "name": "sovrium-desktop",\n  "version": "${desktop}"\n}\n`,
  [DESKTOP_CARGO_TOML]: CARGO_TOML.replace('version = "0.25.0"', `version = "${cargo}"`),
  [DESKTOP_CARGO_LOCK]: CARGO_LOCK.replace(
    'name = "sovrium-desktop"\nversion = "0.25.0"',
    `name = "sovrium-desktop"\nversion = "${lock}"`
  ),
  [DESKTOP_TAURI_CONF]: TAURI_CONF,
})

describe('extractors', () => {
  test('package.json yields its version', () => {
    const result = extractPackageJsonVersion('{"version":"1.2.3"}', 'x')
    expect(result).toEqual({ ok: true, version: '1.2.3' })
  })

  test('a range or a two-part version is a failure, not a pass', () => {
    expect(extractPackageJsonVersion('{"version":"^1.2.3"}', 'x').ok).toBe(false)
    expect(extractPackageJsonVersion('{"version":"1.2"}', 'x').ok).toBe(false)
    expect(extractPackageJsonVersion('{}', 'x').ok).toBe(false)
    expect(extractPackageJsonVersion('not json', 'x').ok).toBe(false)
  })

  test('Cargo.toml reads [package], never a dependency pin', () => {
    // tauri-build and tauri both declare `version = "2.…"`. A whole-file match
    // would find three versions and either fail or read the wrong one.
    expect(extractCargoTomlVersion(CARGO_TOML)).toEqual({ ok: true, version: '0.25.0' })
  })

  test('Cargo.toml without a [package] table fails rather than guessing', () => {
    expect(extractCargoTomlVersion('[dependencies]\ntauri = "2"\n').ok).toBe(false)
  })

  test('Cargo.lock reads only the sovrium-desktop block', () => {
    expect(extractCargoLockVersion(CARGO_LOCK)).toEqual({ ok: true, version: '0.25.0' })
  })

  test('Cargo.lock without the crate fails', () => {
    expect(extractCargoLockVersion('[[package]]\nname = "serde"\nversion = "1.0.0"\n').ok).toBe(
      false
    )
  })

  test('tauri.conf.json accepts the indirection and REFUSES a literal', () => {
    expect(extractTauriVersionIndirection(TAURI_CONF).ok).toBe(true)
    const literal = JSON.stringify({ version: '0.25.0' })
    const refused = extractTauriVersionIndirection(literal)
    expect(refused.ok).toBe(false)
    // The reason must name what it found, or a reader cannot tell a literal
    // from a missing field.
    expect(refused.ok === false && refused.reason).toContain('0.25.0')
  })
})

describe('writers', () => {
  test('rewriteJsonVersion touches only the version line', () => {
    const before = '{\n  "name": "sovrium-desktop",\n  "version": "0.1.0",\n  "private": true\n}\n'
    const after = rewriteJsonVersion(before, '9.9.9', 'x')
    expect(after).toContain('"version": "9.9.9"')
    expect(after).toContain('"name": "sovrium-desktop"')
    expect(after).toContain('"private": true')
  })

  test('rewriteCargoTomlVersion leaves dependency pins alone', () => {
    const after = rewriteCargoTomlVersion(CARGO_TOML, '9.9.9')
    expect(extractCargoTomlVersion(after)).toEqual({ ok: true, version: '9.9.9' })
    expect(after).toContain('tauri-build = { version = "2.5.0"')
    expect(after).toContain('tauri = { version = "2.9.0"')
  })

  test('rewriteCargoLockVersion leaves every other crate alone', () => {
    const after = rewriteCargoLockVersion(CARGO_LOCK, '9.9.9')
    expect(extractCargoLockVersion(after)).toEqual({ ok: true, version: '9.9.9' })
    expect(after).toContain('name = "serde"\nversion = "1.0.230"')
    expect(after).toContain('name = "tauri"\nversion = "2.9.0"')
  })

  test('a writer refuses rather than silently doing nothing', () => {
    expect(() => rewriteJsonVersion('{}', '1.0.0', 'x')).toThrow()
    expect(() => rewriteCargoTomlVersion('[dependencies]\n', '1.0.0')).toThrow()
    expect(() => rewriteCargoLockVersion('version = 4\n', '1.0.0')).toThrow()
  })
})

describe('evaluation', () => {
  test('agreement passes and names the version', () => {
    const outcome = evaluateDesktopVersionDrift([
      { source: ROOT_PACKAGE_JSON, extraction: { ok: true, version: '3.2.1' } },
      { source: DESKTOP_PACKAGE_JSON, extraction: { ok: true, version: '3.2.1' } },
      { source: DESKTOP_CARGO_TOML, extraction: { ok: true, version: '3.2.1' } },
      { source: DESKTOP_CARGO_LOCK, extraction: { ok: true, version: '3.2.1' } },
      {
        source: DESKTOP_TAURI_CONF,
        extraction: { ok: true, version: TAURI_VERSION_INDIRECTION },
      },
    ])
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('3.2.1')
  })

  test('the tauri.conf indirection is NOT compared as a number', () => {
    // If the evaluator folded `../package.json` into the numeric set, a
    // perfectly synced tree would report two "versions" and fail forever.
    const outcome = evaluateDesktopVersionDrift([
      { source: ROOT_PACKAGE_JSON, extraction: { ok: true, version: '3.2.1' } },
      {
        source: DESKTOP_TAURI_CONF,
        extraction: { ok: true, version: TAURI_VERSION_INDIRECTION },
      },
    ])
    expect(outcome.ok).toBe(true)
  })

  test('the canary set carries both directions', () => {
    expect(CANARIES.some((c) => c.expect === 'flag')).toBe(true)
    expect(CANARIES.some((c) => c.expect === 'silent')).toBe(true)
  })
})

describe('scaffold presence', () => {
  test('an EMPTY tree is absent on every manifest', () => {
    const root = writeTree({ [ROOT_PACKAGE_JSON]: '{"version":"0.25.0"}' })
    const { present, missing } = desktopScaffoldPresence(root)
    expect(present).toEqual([])
    expect(missing.length).toBe(DESKTOP_VERSION_FILES.length)
  })

  test('absent scaffold PASSES, and the report says so rather than claiming agreement', () => {
    const root = writeTree({ [ROOT_PACKAGE_JSON]: '{"version":"0.25.0"}' })
    const outcome = runDesktopVersionDrift(root)
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('no desktop scaffold')
  })

  test('a HALF-LANDED scaffold fails', () => {
    // The state a laxer gate goes quiet in: desktop/package.json exists, the
    // Rust side does not.
    const root = writeTree({
      [ROOT_PACKAGE_JSON]: '{"version":"0.25.0"}',
      [DESKTOP_PACKAGE_JSON]: '{"version":"0.25.0"}',
    })
    const outcome = runDesktopVersionDrift(root)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('HALF-LANDED')
  })

  test('a complete, synced tree passes', () => {
    const outcome = runDesktopVersionDrift(writeTree(completeTree()))
    expect(outcome.ok).toBe(true)
  })

  test('a complete tree with a stale Cargo.lock fails and names both versions', () => {
    const outcome = runDesktopVersionDrift(
      writeTree(completeTree('0.25.0', '0.25.0', '0.25.0', '0.24.0'))
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('0.24.0')
    expect(outcome.report).toContain('0.25.0')
  })

  test('a complete tree whose tauri.conf carries a literal fails', () => {
    const files = { ...completeTree(), [DESKTOP_TAURI_CONF]: JSON.stringify({ version: '0.25.0' }) }
    const outcome = runDesktopVersionDrift(writeTree(files))
    expect(outcome.ok).toBe(false)
  })
})
