/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { UNIT_ARGV } from './quality-budgets'
import {
  UNIT_TEST_FILTERS,
  UNIT_TIMINGS_FILE,
  UNIT_WORKERS_ENV,
  defaultUnitWorkers,
  namesFiles,
  resolveUnitWorkers,
  unitTestArgv,
} from './unit-test-command'

const REPO_ROOT = join(import.meta.dir, '..', '..')

describe('defaultUnitWorkers', () => {
  test('is half the cores, rounded down, and never zero', () => {
    expect(defaultUnitWorkers(14)).toBe(7)
    expect(defaultUnitWorkers(3)).toBe(1)
    expect(defaultUnitWorkers(1)).toBe(1)
  })
})

describe('resolveUnitWorkers', () => {
  test('the flag wins over the env, the env over the default', () => {
    expect(resolveUnitWorkers({ [UNIT_WORKERS_ENV]: '3' }, '5', 14)).toBe(5)
    expect(resolveUnitWorkers({ [UNIT_WORKERS_ENV]: '3' }, undefined, 14)).toBe(3)
    expect(resolveUnitWorkers({}, undefined, 14)).toBe(7)
    expect(resolveUnitWorkers({ [UNIT_WORKERS_ENV]: ' ' }, undefined, 14)).toBe(7)
  })

  test('refuses a value that is not a positive integer rather than rounding it', () => {
    for (const bad of ['0', '-2', '1.5', 'O', 'four']) {
      expect(() => resolveUnitWorkers({ [UNIT_WORKERS_ENV]: bad }, undefined, 14)).toThrow(
        'positive integer'
      )
    }
    expect(() => resolveUnitWorkers({}, '', 14)).not.toThrow()
  })
})

describe('unitTestArgv', () => {
  test('keeps the isolation guarantee, never opts out of it, and keeps the filters', () => {
    const argv = unitTestArgv(4)
    expect(argv.slice(0, 2)).toEqual(['bun', 'test'])
    expect(argv).toContain('--isolate')
    expect(argv).not.toContain('--no-isolate')
    expect(argv).toContain('--parallel=4')
    for (const filter of UNIT_TEST_FILTERS) expect(argv).toContain(filter)
  })

  test('orders work by a gitignored timings file', () => {
    const argv = unitTestArgv(2)
    expect(argv).toContain(`--timings=${UNIT_TIMINGS_FILE}`)
    expect(argv).toContain('--update-timings')
    // Written on every run, so it must never be a tracked file.
    const ignored = Bun.spawnSync(['git', 'check-ignore', '-q', UNIT_TIMINGS_FILE], {
      cwd: REPO_ROOT,
    })
    expect(ignored.exitCode).toBe(0)
  }, 30_000)

  test('forwards extra arguments after the filters', () => {
    expect(unitTestArgv(2, ['--bail']).slice(-3)).toEqual([...UNIT_TEST_FILTERS, '--bail'])
  })

  test('a named file or pattern replaces the filters, which would match every unit file', () => {
    for (const extra of [['lane-gates'], ['--bail', './scripts/lib/lane-gates.test.ts']]) {
      const argv = unitTestArgv(2, extra)
      expect(argv.slice(-extra.length)).toEqual(extra)
      for (const filter of UNIT_TEST_FILTERS) expect(argv).not.toContain(filter)
    }
  })

  test('the value of a flag is not a pattern', () => {
    expect(namesFiles([])).toBe(false)
    expect(namesFiles(['-t', 'refuses a value', '--bail'])).toBe(false)
    expect(namesFiles(['--timeout=5000'])).toBe(false)
    expect(namesFiles(['-t', 'refuses a value', 'lane-gates'])).toBe(true)
    expect(namesFiles(['--files-from=list.txt'])).toBe(true)
  })

  test('a pattern alone still never reaches a Playwright spec', () => {
    const bunfig = readFileSync(join(REPO_ROOT, 'bunfig.toml'), 'utf8')
    expect(bunfig).toMatch(/^pathIgnorePatterns = .*"\*\*\/\*\.spec\.ts"/m)
  })
})

describe('the two callers share one command', () => {
  test('the quality Unit Tests step runs unitTestArgv', () => {
    expect(UNIT_ARGV).toEqual(unitTestArgv(resolveUnitWorkers(process.env)))
  })

  test('`bun test:unit` runs the wrapper that builds it', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    expect(pkg.scripts['test:unit']).toBe('bun run scripts/dev/unit-run.ts')
    const wrapper = readFileSync(join(REPO_ROOT, 'scripts', 'dev', 'unit-run.ts'), 'utf8')
    expect(wrapper).toContain('unitTestArgv(workers, rest)')
  })
})
