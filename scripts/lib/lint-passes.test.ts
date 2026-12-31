/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { TYPED_FUNCTIONAL_RULES } from '../../eslint/functional-typed-rules'
import {
  bunLintArgv,
  isIgnoredFileNotice,
  judgeLint,
  ownedDirectiveReport,
  readReport,
  typedPassArgv,
  unusedDirectiveRules,
} from './lint-passes'
import type { LintArgs, LintMessage } from './lint-passes'

const WHOLE: LintArgs = { fix: false, cache: true, paths: [] }

const unused = (names: readonly string[]): LintMessage => ({
  ruleId: null,
  severity: 2,
  message:
    names.length === 0
      ? 'Unused eslint-disable directive (no problems were reported).'
      : `Unused eslint-disable directive (no problems were reported from ${names
          .map((name) => `'${name}'`)
          .join(' or ')}).`,
  line: 3,
  column: 1,
})

const typed = 'functional/immutable-data'

describe('bun lint pass', () => {
  test('turns off exactly the typed functional rules, by name, and never allows unsupported rules', () => {
    const argv = bunLintArgv(WHOLE)
    expect(argv.slice(0, 3)).toEqual(['bun', 'lint', '--no-script'])
    expect(argv).not.toContain('--allow-unsupported')
    const offs = argv.filter((arg) => arg.endsWith(': off'))
    expect(offs).toEqual(TYPED_FUNCTIONAL_RULES.map((rule) => `${rule}: off`))
    expect(argv.at(-1)).toBe('.')
  })

  test('--fix never removes a directive', () => {
    for (const argv of [
      bunLintArgv({ ...WHOLE, fix: true }),
      typedPassArgv({ ...WHOLE, fix: true }),
    ]) {
      const index = argv.indexOf('--fix-type')
      expect(index).toBeGreaterThan(-1)
      expect(argv[index + 1]).not.toContain('directive')
    }
  })
})

describe('typed pass', () => {
  test('lints the typed targets by default and named paths when given', () => {
    expect(typedPassArgv(WHOLE).slice(-2)).toEqual(['src', '*.config.ts'])
    expect(typedPassArgv({ ...WHOLE, paths: ['src/a.ts'] }).at(-1)).toBe('src/a.ts')
    expect(typedPassArgv({ ...WHOLE, cache: false })).not.toContain('--cache')
  })
})

describe('unused directives', () => {
  test('reads the rule names, or none for a blanket directive', () => {
    expect(unusedDirectiveRules(unused(['a', 'b']))).toEqual(['a', 'b'])
    expect(unusedDirectiveRules(unused([]))).toEqual([])
    expect(unusedDirectiveRules({ ...unused(['a']), ruleId: 'x' })).toBeUndefined()
  })

  test('a pass keeps only the rules it owns', () => {
    const ownsTyped = (rule: string) => rule === typed
    expect(ownedDirectiveReport(unused(['no-console']), ownsTyped)).toBeUndefined()
    expect(ownedDirectiveReport(unused([typed]), ownsTyped)).toEqual(unused([typed]))
    expect(ownedDirectiveReport(unused([typed, 'no-console']), ownsTyped)?.message).toBe(
      unused([typed]).message
    )
    expect(ownedDirectiveReport(unused([]), ownsTyped)).toBeUndefined()
  })

  test('the judge splits directive reports by owner and keeps every other problem', () => {
    const bun = [
      {
        filePath: 'a.ts',
        messages: [
          unused([typed]),
          unused(['no-console', typed]),
          unused([]),
          { ruleId: 'no-var', severity: 1, message: 'Unexpected var' },
        ],
      },
    ]
    const narrow = [
      {
        filePath: 'a.ts',
        messages: [
          unused(['no-console']),
          unused([typed]),
          { ruleId: typed, severity: 2, message: 'x' },
        ],
      },
    ]
    const findings = judgeLint(bun, narrow)
    expect(findings.map((finding) => [finding.pass, finding.ruleId, finding.message])).toEqual([
      ['bun lint', null, unused(['no-console']).message],
      ['bun lint', null, unused([]).message],
      ['bun lint', 'no-var', 'Unexpected var'],
      ['typed pass', null, unused([typed]).message],
      ['typed pass', typed, 'x'],
    ])
  })
})

describe('reports', () => {
  test('exit 2, a crash or a non-JSON report is a refusal, never a pass', () => {
    expect(typeof readReport('p', { exitCode: 2, stdout: '[]', stderr: 'refused' })).toBe('string')
    expect(typeof readReport('p', { exitCode: 0, stdout: 'oops', stderr: '' })).toBe('string')
    expect(typeof readReport('p', { exitCode: 0, stdout: '{}', stderr: '' })).toBe('string')
    expect(readReport('p', { exitCode: 1, stdout: '[]', stderr: '' })).toEqual([])
  })
})

describe('isIgnoredFileNotice', () => {
  const notice =
    'File ignored because of a matching ignore pattern. Use "--no-ignore" to disable file ignore settings or use "--no-warn-ignored" to suppress this warning.'

  test('drops the notice for a named file the config ignores', () => {
    expect(isIgnoredFileNotice({ ruleId: null, severity: 1, message: notice })).toBe(true)
    expect(
      judgeLint(
        [{ filePath: 'eslint/x.ts', messages: [{ ruleId: null, severity: 1, message: notice }] }],
        []
      )
    ).toEqual([])
  })

  test('keeps a rule finding whose text happens to match', () => {
    expect(isIgnoredFileNotice({ ruleId: 'no-var', severity: 2, message: notice })).toBe(false)
  })
})
