/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps Impeccable Version Drift honest.
 *
 * The in-file canaries prove the comparison discriminates; these cover the
 * readers against the REAL files (a reader that returns nothing makes every
 * set "consistent"), the clause-4 directory scan on a scratch tree, and the
 * live verdict on this checkout.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  LICENCE_FILES,
  SKILL_DIR,
  assetFor,
  detectImpeccableDrift,
  findForbiddenCopies,
  findMissingLicences,
  formatImpeccableReport,
  readChecksumRows,
  readLockFacts,
  readSkillVersion,
  runImpeccableVersionDrift,
} from './check-impeccable-version-drift'
import type { ImpeccableFacts } from './check-impeccable-version-drift'

const ROOT = join(import.meta.dir, '..', '..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')

const CONSISTENT: ImpeccableFacts = {
  pin: '1.2.3',
  lock: {
    specifier: '1.2.3',
    resolved: '1.2.3',
    optional: { 'linux-x64': '0.9.0' },
    platformPackages: { 'linux-x64': '0.9.0' },
  },
  skillVersion: '1.2.3',
  engineVersion: '0.9.0',
  checksumRows: [{ version: '0.9.0', asset: 'impeccable-linux-x64' }],
  forbiddenCopies: [],
  missingLicences: [],
}

describe('the readers, on the real files', () => {
  test('bun.lock yields the pin, the resolution and every platform package', () => {
    const lock = readLockFacts(read('bun.lock'))
    const pin = (JSON.parse(read('package.json')) as { devDependencies: Record<string, string> })
      .devDependencies['impeccable']
    expect(lock.specifier).toBe(pin)
    expect(lock.resolved).toBe(pin)
    expect(Object.keys(lock.platformPackages).length).toBeGreaterThanOrEqual(4)
    expect(Object.keys(lock.optional).sort()).toEqual(Object.keys(lock.platformPackages).sort())
  })

  test('SKILL.md front matter yields a version', () => {
    expect(readSkillVersion(read(`${SKILL_DIR}/SKILL.md`))).toMatch(/^\d+\.\d+\.\d+/)
  })

  test('engine-checksums.txt yields one row per platform, comments skipped', () => {
    const rows = readChecksumRows(read(`${SKILL_DIR}/scripts/engine-checksums.txt`))
    expect(rows.length).toBeGreaterThanOrEqual(4)
    expect(rows.every((row) => row.asset.startsWith('impeccable-'))).toBe(true)
  })
})

describe('readSkillVersion', () => {
  test('reads a quoted version and ignores a version outside the front matter', () => {
    expect(readSkillVersion("---\nversion: '2.0.0'\n---\n")).toBe('2.0.0')
    expect(readSkillVersion('no front matter\nversion: 2.0.0\n')).toBeUndefined()
  })
})

describe('assetFor', () => {
  test('names the plain and the Windows asset', () => {
    expect(assetFor('windows-x64')).toContain('impeccable-windows-x64.exe')
    expect(assetFor('linux-arm64')).toContain('impeccable-linux-arm64')
  })
})

describe('detectImpeccableDrift', () => {
  test('a consistent set has no finding', () => {
    expect(detectImpeccableDrift(CONSISTENT)).toEqual([])
  })

  test('a missing pin is a finding, not a crash', () => {
    expect(detectImpeccableDrift({ ...CONSISTENT, pin: undefined }).join('\n')).toContain(
      'pins no `impeccable`'
    )
  })

  test('an optional dependency the lockfile never resolves is named', () => {
    const findings = detectImpeccableDrift({
      ...CONSISTENT,
      lock: {
        ...CONSISTENT.lock,
        optional: { ...CONSISTENT.lock.optional, 'linux-arm64': '0.9.0' },
      },
    })
    expect(findings.join('\n')).toContain('never resolves it')
  })

  test('the report names each finding and the recipe', () => {
    const report = formatImpeccableReport(['a', 'b'])
    expect(report).toContain('2 Impeccable version disagreement(s)')
    expect(report).toContain('docs/infrastructure/quality/impeccable.md')
    expect(report).toContain('never `impeccable update`')
  })
})

describe('findMissingLicences', () => {
  test('the vendored copy carries every licence text', () => {
    expect(findMissingLicences()).toEqual([])
  })

  test('names an absent file and one that is not the upstream text', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-impeccable-licences-'))
    try {
      for (const [file, line] of Object.entries(LICENCE_FILES))
        writeFileSync(join(root, file), line)
      rmSync(join(root, 'NOTICE.md'))
      writeFileSync(join(root, 'LICENSE'), 'another text')
      expect(findMissingLicences(root)).toEqual(['LICENSE', 'NOTICE.md'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('is a finding of the gate', () => {
    expect(
      detectImpeccableDrift({ ...CONSISTENT, missingLicences: ['LICENSE'] }).join('\n')
    ).toContain('the copy travels with its licences')
  })
})

describe('findForbiddenCopies', () => {
  test('finds an Impeccable entry under .github and nothing else', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-impeccable-copies-'))
    try {
      mkdirSync(join(root, '.github/agents'), { recursive: true })
      mkdirSync(join(root, '.github/hooks'), { recursive: true })
      writeFileSync(join(root, '.github/agents/impeccable-documenter.agent.md'), '')
      writeFileSync(join(root, '.github/agents/reviewer.agent.md'), '')
      writeFileSync(join(root, '.github/hooks/impeccable.json'), '{}')
      expect([...findForbiddenCopies(root)].sort()).toEqual([
        '.github/agents/impeccable-documenter.agent.md',
        '.github/hooks/impeccable.json',
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('an absent .github tree is clean', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-impeccable-copies-'))
    try {
      expect(findForbiddenCopies(root)).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('the live verdict', () => {
  test('this checkout is consistent', () => {
    const outcome = runImpeccableVersionDrift()
    expect(outcome.report).toContain('consistent')
    expect(outcome.ok).toBe(true)
  })
})
