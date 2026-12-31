/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  PROGRESS_FLAGS,
  classifyStoryValidationFailure,
  progressExitCode,
  progressFlagRefusal,
  refuseUnknownProgressFlags,
  unknownProgressFlags,
} from './progress-cli'

const exit = (code: number): never => {
  throw new Error(`exit ${code}`)
}

describe('unknown flags are refused before anything runs', () => {
  test('a typo of --strict is refused, not run non-strict', () => {
    expect(unknownProgressFlags(['--stict'])).toEqual(['--stict'])
    expect(progressFlagRefusal(['--stict'])).toContain('unknown flag: --stict')
  })

  test('every accepted flag passes, and --filter takes its value', () => {
    const valid = [
      ...PROGRESS_FLAGS.filter((flag) => flag !== '--filter'),
      '--filter=version',
      '--',
    ]
    expect(unknownProgressFlags(valid)).toEqual([])
  })

  test('a bare --filter without a value is refused', () => {
    expect(unknownProgressFlags(['--filter'])).toEqual(['--filter (needs =<pattern>)'])
  })

  test('the refusal exits 2', () => {
    const printed: string[] = []
    expect(() =>
      refuseUnknownProgressFlags(['--strict', '--skip-storys'], (m) => printed.push(m), exit)
    ).toThrow('exit 2')
    expect(printed.join('')).toContain('--skip-storys')
    expect(() => refuseUnknownProgressFlags(['--strict'], () => undefined, exit)).not.toThrow()
  })

  test('every flag check-progress.ts reads is declared here (and nothing else)', () => {
    // The list is the refusal's allow-list: a flag read in main() but missing
    // here would be refused; one declared here but never read would pass silently.
    const source = readFileSync(join(import.meta.dir, 'check-progress.ts'), 'utf8')
    const read = new Set(
      [
        ...source.matchAll(
          /args\.(?:includes|find)\(\s*(?:\(a\) => a\.startsWith\()?'(--[a-z-]+)=?'/g
        ),
      ]
        .map((match) => match[1])
        .filter((flag): flag is string => flag !== undefined)
    )
    expect([...read].sort()).toEqual([...PROGRESS_FLAGS].sort())
  })
})

describe('a throw inside user-story validation is never a silent pass', () => {
  test('ENOENT (a fixture tree) is a skip that counts as a warning', () => {
    const failure = classifyStoryValidationFailure(
      Object.assign(new Error("ENOENT: no such file, scandir 'src/domain/models/api'"), {
        code: 'ENOENT',
      })
    )
    expect(failure).toMatchObject({ errors: 0, warnings: 1 })
    expect(failure.message).toContain('skipped')
  })

  test('any other throw is an error', () => {
    expect(classifyStoryValidationFailure(new TypeError('x is undefined'))).toMatchObject({
      errors: 1,
      warnings: 0,
    })
    expect(classifyStoryValidationFailure('a string')).toMatchObject({ errors: 1 })
    expect(
      classifyStoryValidationFailure(Object.assign(new Error('denied'), { code: 'EACCES' }))
    ).toMatchObject({ errors: 1 })
  })
})

describe('progressExitCode', () => {
  const base = { totalErrors: 0, totalWarnings: 0, strict: false, noError: false }

  test('errors fail, strict or not', () => {
    expect(progressExitCode({ ...base, totalErrors: 1 })).toBe(1)
    expect(progressExitCode({ ...base, totalErrors: 1, strict: true })).toBe(1)
  })

  test('warnings fail only under --strict', () => {
    expect(progressExitCode({ ...base, totalWarnings: 3 })).toBe(0)
    expect(progressExitCode({ ...base, totalWarnings: 3, strict: true })).toBe(1)
  })

  test('suggestions never gate: a clean count passes under --strict', () => {
    expect(progressExitCode({ ...base, strict: true })).toBe(0)
  })

  test('--no-error turns every failure into exit 0', () => {
    expect(
      progressExitCode({ totalErrors: 2, totalWarnings: 2, strict: true, noError: true })
    ).toBe(0)
  })

  test('main() exits through progressExitCode, not an inline process.exit(1)', () => {
    // Keep the exit decision in the tested function, not inline in main().
    const source = readFileSync(join(import.meta.dir, 'check-progress.ts'), 'utf8')
    const main = source.slice(source.indexOf('async function main()'))
    expect(main).toContain('progressExitCode({')
    expect(main.match(/process\.exit\(1\)/g) ?? []).toHaveLength(1) // the crash handler only
  })
})
