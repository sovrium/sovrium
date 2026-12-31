/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the embedded TypeScript stdlib drift sentinel.
 *
 * `runEmbeddedTsDrift` already accepts a `root` parameter (the `CWD_OVERRIDE`
 * contract the real e2e fixture relies on), so every fixture here is a real
 * synthetic directory rather than a mock of `readFile` — closer to what the
 * check actually does, and immune to a future refactor of how it reads files.
 *
 * The anchored `"typescript":` regex is the one thing in this file that has a
 * documented false-positive shape: an unanchored version would match
 * `@typescript-eslint/*` rows too, since bun.lock nests packages under keys
 * that legitimately contain the substring "typescript". That shape is pinned
 * below rather than trusted to the anchor holding forever.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { runEmbeddedTsDrift } from './check-embedded-ts-version-drift'

const GENERATED_REL = [
  'src',
  'infrastructure',
  'automations',
  'typescript-validator',
  'embedded-ts-lib-types.generated.ts',
]

/** A fresh temp repository root with `bun.lock` and the generated sentinel file. */
const writeFixture = (
  root: string,
  { bunLock, generated }: { readonly bunLock?: string; readonly generated?: string }
): void => {
  if (bunLock !== undefined) writeFileSync(join(root, 'bun.lock'), bunLock)
  if (generated !== undefined) {
    const dir = join(root, ...GENERATED_REL.slice(0, -1))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(root, ...GENERATED_REL), generated)
  }
}

const bunLockWith = (typescriptVersion: string): string =>
  [
    '{',
    '  "packages": {',
    `    "typescript": ["typescript@${typescriptVersion}", "", {}, "sha512-x"],`,
    '    "@typescript-eslint/parser": ["@typescript-eslint/parser@8.0.0", "", {}, "sha512-y"]',
    '  }',
    '}',
  ].join('\n')

const sentinelWith = (version: string): string =>
  `// Generated. Do not edit.\n// SOVRIUM_TS_LIB_VERSION: ${version}\nexport const libSource = ''\n`

describe('runEmbeddedTsDrift', () => {
  test('is clean when the lockfile version and the sentinel agree', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-ts-lib-drift-'))
    try {
      writeFixture(root, { bunLock: bunLockWith('6.0.3'), generated: sentinelWith('6.0.3') })
      const outcome = await runEmbeddedTsDrift(root)
      expect(outcome.ok).toBe(true)
      expect(outcome.report).toContain('typescript@6.0.3')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('flags a divergence and names both versions plus the regenerate command', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-ts-lib-drift-'))
    try {
      writeFixture(root, { bunLock: bunLockWith('6.1.0'), generated: sentinelWith('6.0.3') })
      const outcome = await runEmbeddedTsDrift(root)
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain('typescript@6.1.0')
      expect(outcome.report).toContain('6.0.3')
      expect(outcome.report).toContain('bun run scripts/build/generate-embedded-ts-lib-types.ts')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a missing sentinel is reported, never silently treated as matching', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-ts-lib-drift-'))
    try {
      writeFixture(root, { bunLock: bunLockWith('6.0.3') })
      const outcome = await runEmbeddedTsDrift(root)
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain('missing the')
      expect(outcome.report).toContain('SOVRIUM_TS_LIB_VERSION')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a `@typescript-eslint/*` row is never read as the resolved typescript version', async () => {
    // This is the anchoring false-positive the regex header documents: were
    // the match unanchored, a lockfile listing only the eslint package (no
    // bare "typescript" key at all) could resolve to ITS version instead of
    // throwing "not found" — silently comparing the wrong package.
    const root = mkdtempSync(join(tmpdir(), 'sovrium-ts-lib-drift-'))
    try {
      writeFileSync(
        join(root, 'bun.lock'),
        [
          '{',
          '  "packages": {',
          '    "@typescript-eslint/parser": ["@typescript-eslint/parser@8.0.0", "", {}, "sha512-y"]',
          '  }',
          '}',
        ].join('\n')
      )
      await expect(runEmbeddedTsDrift(root)).rejects.toThrow(
        'could not find resolved typescript@X.Y.Z entry in bun.lock'
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('an unreadable bun.lock throws rather than reporting a clean match', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-ts-lib-drift-missing-lock-'))
    try {
      await expect(runEmbeddedTsDrift(root)).rejects.toThrow()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

// =============================================================================
// REGRESSION — the real repository
// =============================================================================

describe('runEmbeddedTsDrift against the real repository', () => {
  test('the embedded stdlib corpus matches the resolved typescript version', async () => {
    const outcome = await runEmbeddedTsDrift()
    expect(outcome.ok).toBe(true)
  })
})
