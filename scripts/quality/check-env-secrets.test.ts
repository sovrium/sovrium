/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { CommandServiceLive, spawn, type CommandError } from '../lib/effect/command-service'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  ALLOWED_FINDINGS,
  isAllowedFinding,
  isSecretLikeKey,
  listTreeFiles,
  parseArgs,
  scanEnvContent,
  scanFile,
} from './check-env-secrets'
import { isPlaceholderValue, isScannablePath } from './check-env-secrets-patterns'

/**
 * Secret-shaped fixtures are assembled at runtime: a literal one in this file
 * would be a finding of the gate under test (see check-env-secrets-patterns.test.ts).
 */
const j = (...parts: readonly string[]): string => parts.join('')
const STRIPE_LIVE = j('sk', '_live_', '4eC39HqLyjWDarjtT1zdp7dc')
const AWS_ID = j('AKIA', 'IOSFODNN7HJQR2P9')
const GITHUB = j('gh', 'p_', 'realLookingToken1234567890ABCDefghij')

/**
 * `git ls-files`, via {@link spawn} (SC2) rather than `execFileSync` — see
 * check-env-secrets.ts.
 *
 * The declared error channel is `CommandError`, not `never`: `Effect.provide`
 * discharges the REQUIREMENT, and a command that exits non-zero still fails.
 * Annotating it `never` would have been the type lying about the one outcome a
 * test most needs to see.
 */
const gitLsFiles = (args: readonly string[]): Effect.Effect<string, CommandError, never> =>
  spawn(['git', ...args], { timeout: 30_000 }).pipe(
    Effect.map((result) => result.stdout),
    Effect.provide(CommandServiceLive)
  )

describe('isSecretLikeKey', () => {
  test('flags secret-like keys', () => {
    for (const key of [
      'AUTH_SECRET',
      'STRIPE_API_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'SMTP_PASSWORD',
      // The canonical abbreviated form. `/PASSWORD/i` does not match it, so it
      // needs its own `/_PASS$/i` pattern — see check-env-secrets.ts.
      'SMTP_PASS',
      'GITHUB_TOKEN',
      'SOVRIUM_ENCRYPTION_KEY',
      'DATABASE_URL',
    ]) {
      expect(isSecretLikeKey(key)).toBe(true)
    }
  })

  test('ignores non-secret keys', () => {
    for (const key of [
      'PORT',
      'AUTH_ADMIN_EMAIL',
      'AUTH_ADMIN_NAME',
      'SOVRIUM_DATA_DIR',
      'SMTP_HOST',
      'SOVRIUM_UPDATE_API_HOST',
    ]) {
      expect(isSecretLikeKey(key)).toBe(false)
    }
  })
})

describe('isPlaceholderValue', () => {
  test('empty / placeholder values are safe', () => {
    for (const value of [
      '',
      'change-me',
      'dev-preview-cloud-secret-change-me',
      'preview-dummy',
      'your-api-key-here',
      '<generate with: sovrium secret generate>',
      'postgres://user@localhost:5432/db',
      'sqlite:./data.db',
    ]) {
      expect(isPlaceholderValue(value)).toBe(true)
    }
  })

  test('real-looking secrets are NOT placeholders', () => {
    for (const value of [
      STRIPE_LIVE,
      AWS_ID,
      'p8f3kx91ZmQ7v2',
      // Whole-token rule: these only contain a placeholder word.
      'cloud-dev-admin-pw',
      j('sk', '_test_', '4eC39HqLyjWDarjtT1zdp7dc'),
      'postgres://admin:s3cr3tP@ss@db.prod.internal:5432/app',
    ]) {
      expect(isPlaceholderValue(value)).toBe(false)
    }
  })
})

describe('scanEnvContent', () => {
  test('a placeholder-only file passes (no violations)', () => {
    const content = [
      '# header comment',
      'PORT=5001',
      'AUTH_SECRET=dev-preview-secret-change-me',
      'STRIPE_API_KEY=preview-dummy',
      // Both spellings: `/PASSWORD/i` covers the long form, `/_PASS$/i` the
      // canonical abbreviated one the engine actually reads.
      'SMTP_PASSWORD=',
      'SMTP_PASS=',
      'AUTH_ADMIN_NAME=Partner Admin',
    ].join('\n')
    expect(scanEnvContent('src/admin/.env.example', content)).toEqual([])
  })

  test('a real secret on a secret-like key is a violation', () => {
    const content = ['PORT=5001', `STRIPE_API_KEY=${STRIPE_LIVE}`].join('\n')
    const violations = scanEnvContent('src/admin/.env.example', content)
    expect(violations).toHaveLength(1)
    expect(violations[0]?.key).toBe('STRIPE_API_KEY')
    expect(violations[0]?.line).toBe(2)
  })

  test('a real value on a NON-secret key is fine', () => {
    const content = 'AUTH_ADMIN_EMAIL=admin@partner.local'
    expect(scanEnvContent('src/admin/.env.example', content)).toEqual([])
  })

  test('comments and blank lines are ignored', () => {
    const content = ['', '# AUTH_SECRET=real-but-commented-value', '   ', 'PORT=3000'].join('\n')
    expect(scanEnvContent('.env.example', content)).toEqual([])
  })

  test('handles `export KEY=value` form', () => {
    const content = `export GITHUB_TOKEN=${GITHUB}`
    const violations = scanEnvContent('.env.ci', content)
    expect(violations).toHaveLength(1)
    expect(violations[0]?.key).toBe('GITHUB_TOKEN')
  })
})

describe('the tracked corpus', () => {
  test(
    'the scan still has a real corpus after the exclusion',
    async () => {
      // A floor, not an exact count. Its job is to fail if the path filter
      // ever matches everything — an empty corpus reports "no committed
      // secrets" and is indistinguishable from a clean tree.
      //
      // Two are tracked (`.env.example`, `src/admin/.env.example`), and the floor
      // sits AT that count. A template's `.env.example` is GENERATED at
      // `sovrium init` (ADR-035 A4.3), so it is not in the tracked corpus. Raise it
      // when a tracked `.env*` file is added.
      const stdout = await Effect.runPromise(
        gitLsFiles(['ls-files', '*.env', '*.env.*', '.env', '.env.*'])
      )
      const tracked = stdout
        .split('\n')
        .map((f) => f.trim())
        .filter((f) => f !== '')

      const scanned = tracked.filter(isScannablePath)

      expect(scanned.length).toBeGreaterThanOrEqual(2)
      expect(scanned).toContain('.env.example')
      // No path rule hides a committed template.
      expect(scanned).toEqual(tracked)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('scanFile — both passes, one verdict', () => {
  test('an uncommented password line is reported once, not by both passes', () => {
    const content = j('AUTH_ADMIN', '_PASSWORD=', 'Fernhill-Demo-', 'Password-2026')
    const findings = scanFile('src/templates/x/.env.example', content, [])
    expect(findings).toEqual([
      {
        file: 'src/templates/x/.env.example',
        line: 1,
        subject: 'AUTH_ADMIN_PASSWORD',
        rule: 'env-secret-value',
      },
    ])
  })

  test('a content pattern fires in any file type, the harness files included', () => {
    const findings = scanFile('.claude/skills/x/SKILL.md', `token ${GITHUB}`, [])
    expect(findings.map((finding) => finding.rule)).toEqual(['github-token'])
  })

  test('an allowlisted (file, subject) pair is dropped; the same subject elsewhere is not', () => {
    const allowed = [{ file: 'specs/a.spec.ts', subject: 'stripe-key', reason: 'fixture' }]
    const line = `const k = '${STRIPE_LIVE}'`
    expect(scanFile('specs/a.spec.ts', line, allowed)).toEqual([])
    expect(scanFile('specs/b.spec.ts', line, allowed)).toHaveLength(1)
  })

  test('a trailing-slash entry is a directory prefix', () => {
    const allowed = [{ file: 'docs/canvas/', subject: 'stripe-key', reason: 'mock' }]
    const finding = {
      file: 'docs/canvas/deep/a.html',
      line: 1,
      subject: 'stripe-key',
      rule: 'stripe-key',
    }
    expect(isAllowedFinding(finding, allowed)).toBe(true)
    expect(isAllowedFinding({ ...finding, file: 'docs/canvas-other/a.html' }, allowed)).toBe(false)
  })

  test('every standing allowlist entry carries a reason', () => {
    for (const entry of ALLOWED_FINDINGS) {
      expect(entry.reason.length).toBeGreaterThan(10)
    }
  })
})

describe('parseArgs', () => {
  test('no argument scans the tracked files', () => {
    expect(parseArgs([])).toEqual({ kind: 'tracked' })
  })
  test('--dir takes exactly one path', () => {
    expect(parseArgs(['--dir', '/tmp/tree'])).toEqual({ kind: 'dir', root: '/tmp/tree' })
    expect(() => parseArgs(['--dir'])).toThrow(/usage/)
  })
  test('an unknown flag is a usage error, not a silent default scan', () => {
    expect(() => parseArgs(['--unknown'])).toThrow(/usage/)
  })
})

describe('listTreeFiles — the --dir walk', () => {
  test('lists regular files relative to the root and skips vendor/, node_modules/ and binaries', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-secret-tree-'))
    try {
      mkdirSync(join(root, 'src/a'), { recursive: true })
      mkdirSync(join(root, 'node_modules/x'), { recursive: true })
      mkdirSync(join(root, 'vendor/y'), { recursive: true })
      writeFileSync(join(root, 'src/a/index.ts'), 'x')
      writeFileSync(join(root, '.env.example'), 'x')
      writeFileSync(join(root, 'node_modules/x/i.js'), 'x')
      writeFileSync(join(root, 'vendor/y/z.ts'), 'x')
      writeFileSync(join(root, 'hero.avif'), 'x')
      expect([...listTreeFiles(root)].sort()).toEqual(['.env.example', 'src/a/index.ts'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
