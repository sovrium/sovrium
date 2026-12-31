/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { UNIT_ARGV, UNIT_COMMAND, UNIT_ENV } from './quality-budgets'

/**
 * Most tests here start a `bun test` of their own.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

// `RuleTester.itOnly = it.only` would pass without the CI variable and fail
// every CI unit shard (CI=true), because Bun throws on a mere READ of `it.only`
// under CI. These tests prove UNIT_ENV reproduces that refusal and that the
// quality step actually runs under it.

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-quality-budgets-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const FIXTURE = [
  "import { it } from 'bun:test'",
  'const focused = it.only',
  "it('reads it.only without calling it', () => { void focused })",
  '',
].join('\n')

const runFixture = (env: Readonly<Record<string, string>>) => {
  writeFileSync(join(scratch, 'reads-only.test.ts'), FIXTURE)
  const proc = Bun.spawnSync([process.execPath, 'test', './reads-only.test.ts'], {
    cwd: scratch,
    env: { ...(process.env as Record<string, string>), ...env },
  })
  return { exitCode: proc.exitCode, output: `${proc.stdout.toString()}${proc.stderr.toString()}` }
}

describe('UNIT_ENV', () => {
  test('a file that merely reads `it.only` fails under UNIT_ENV, as on CI', () => {
    const run = runFixture(UNIT_ENV)
    expect(run.exitCode).not.toBe(0)
    expect(run.output).toContain('.only is disabled in CI environments')
  })

  test('the same file passes without it — the gap UNIT_ENV closes', () => {
    expect(runFixture({ CI: 'false' }).exitCode).toBe(0)
  })

  test('the quality Unit Tests step spawns UNIT_ARGV under UNIT_ENV', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'quality', 'check-quality.ts'), 'utf8')
    expect(source).toMatch(
      /runCheck\(\s*'Unit Tests',\s*UNIT_COMMAND\.argv,\s*budgets\.unitTests,\s*\[\],\s*UNIT_COMMAND\.env\s*\)/
    )
    expect(UNIT_COMMAND).toEqual({ argv: UNIT_ARGV, env: { ...UNIT_ENV } })
    expect(UNIT_ARGV).toContain('--isolate')
  })
})
