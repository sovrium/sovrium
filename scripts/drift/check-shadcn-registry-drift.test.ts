/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for Shadcn Registry Drift, proven on a FIXTURE snapshot written to
 * a temporary root rather than on the real one.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  DERIVATIONS,
  GENERATED_ASSETS_CHECK,
  GENERATOR_PATH,
  SNAPSHOT_DIR,
  bareVersion,
  collectRegistryInput,
  evaluateShadcnRegistryDrift,
  parseManifest,
  sha256,
} from './check-shadcn-registry-drift'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

interface FixtureOptions {
  readonly pinned?: string
  readonly manifestVersion?: string
  readonly snapshot?: boolean
  readonly tamper?: boolean
  readonly generatorReadsSnapshot?: boolean
  readonly registered?: readonly string[]
}

const fixture = (options: FixtureOptions = {}): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-shadcn-registry-'))
  roots.push(root)
  const devDependencies = options.pinned === undefined ? {} : { shadcn: options.pinned }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ devDependencies }))
  mkdirSync(join(root, 'scripts/build'), { recursive: true })
  mkdirSync(join(root, 'scripts/drift'), { recursive: true })
  writeFileSync(
    join(root, GENERATOR_PATH),
    options.generatorReadsSnapshot === true ? "const S = 'scripts/baselines/shadcn-registry'" : ''
  )
  writeFileSync(
    join(root, GENERATED_ASSETS_CHECK),
    (options.registered ?? DERIVATIONS).map((f) => `file: '${f}',`).join('\n')
  )
  if (options.snapshot === false) return root
  const dir = join(root, SNAPSHOT_DIR)
  mkdirSync(join(dir, 'colors'), { recursive: true })
  const files = { 'index.json': '{"name":"base-nova"}', 'colors/neutral.json': '{"x":1}' }
  for (const [file, body] of Object.entries(files)) writeFileSync(join(dir, file), body)
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify({
      shadcn: options.manifestVersion ?? '4.21.4',
      files: Object.entries(files).map(([file, body]) => ({ file, sha256: sha256(body) })),
    })
  )
  if (options.tamper === true) writeFileSync(join(dir, 'index.json'), '{"name":"edited"}')
  return root
}

const run = (options: FixtureOptions) =>
  evaluateShadcnRegistryDrift(collectRegistryInput(fixture(options)))

describe('Shadcn Registry Drift', () => {
  test('LOUD SKIP with no snapshot: ok, and the report says nothing was compared', () => {
    const outcome = run({ snapshot: false })
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('SKIPPED')
  })

  test('a matching pin and untouched bytes pass', () => {
    const outcome = run({ pinned: '4.21.4' })
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('2 file(s) hashed')
  })

  test('a caret range compares to the bare version', () => {
    expect(bareVersion('^4.21.4')).toBe('4.21.4')
    expect(run({ pinned: '^4.21.4' }).ok).toBe(true)
  })

  test('(1) a pin that disagrees with the manifest fails', () => {
    const outcome = run({ pinned: '4.22.0' })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(1) PIN')
  })

  test('(1) a snapshot with no devDependency fails', () => {
    expect(run({}).report).toContain('declares no `shadcn` devDependency')
  })

  test('(2) a hand-edited upstream file fails on its hash', () => {
    const outcome = run({ pinned: '4.21.4', tamper: true })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(2) BYTES: scripts/baselines/shadcn-registry/index.json')
  })

  test('(3) abstains until the generator reads the snapshot', () => {
    const outcome = run({ pinned: '4.21.4', registered: [] })
    expect(outcome.ok).toBe(true)
  })

  test('(3) once active, an unregistered derivation fails', () => {
    const outcome = run({
      pinned: '4.21.4',
      generatorReadsSnapshot: true,
      registered: DERIVATIONS.slice(1),
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(`(3) DERIVED: ${DERIVATIONS[0]}`)
  })

  test('(3) once active, all six registered pass', () => {
    const outcome = run({ pinned: '4.21.4', generatorReadsSnapshot: true })
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('6 derivations registered')
  })

  test('a malformed manifest is a finding, not a skip', () => {
    expect(() => parseManifest({ shadcn: '1', files: [] })).toThrow(/files/)
    expect(() => parseManifest({ files: [{ file: 'a', sha256: 'x'.repeat(64) }] })).toThrow()
    expect(parseManifest({ version: '1', files: [{ path: 'a', sha256: 'a'.repeat(64) }] })).toEqual(
      { version: '1', files: [{ file: 'a', sha256: 'a'.repeat(64) }] }
    )
  })
})
