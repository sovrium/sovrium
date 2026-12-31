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
  bumpingNotes,
  commitsVerdict,
  driftReport,
  killedReport,
  misclassifiedCommits,
  notGreenLine,
  parseGatesLaneArgs,
  recheckOf,
  unitVerdict,
} from './gates-lane'

describe('parseGatesLaneArgs', () => {
  test('defaults run everything against the detected base', () => {
    expect(parseGatesLaneArgs([])).toEqual({ plan: false, unit: true, base: undefined })
  })

  test('flags, a leading separator and --base are read', () => {
    expect(parseGatesLaneArgs(['--', '--plan', '--no-unit', '--base', 'main'])).toEqual({
      plan: true,
      unit: false,
      base: 'main',
    })
  })

  test('an unknown argument or a --base without a branch is a usage error', () => {
    expect(typeof parseGatesLaneArgs(['--quality'])).toBe('string')
    expect(typeof parseGatesLaneArgs(['--base'])).toBe('string')
    expect(typeof parseGatesLaneArgs(['--base', '--plan'])).toBe('string')
  })
})

describe('unitVerdict', () => {
  test('a red that passes alone is load, and the step stays green', () => {
    const v = unitVerdict(
      1,
      ['a.test.ts'],
      [{ file: 'a.test.ts', passesAlone: true, logPath: 'l' }]
    )
    expect(v.verdict).toBe('green')
    expect(v.notes).toEqual(['load: a.test.ts failed in the suite and passes alone'])
  })

  test('a red that fails alone is a finding', () => {
    const v = unitVerdict(
      1,
      ['a.test.ts'],
      [{ file: 'a.test.ts', passesAlone: false, logPath: 'l' }]
    )
    expect(v.verdict).toBe('red')
  })

  test('a red suite that names no file is red, never green', () => {
    expect(unitVerdict(1, [], []).verdict).toBe('red')
    expect(unitVerdict(0, [], []).verdict).toBe('green')
  })
})

describe('driftReport', () => {
  test('a cut-off check names what to re-run and is not green', () => {
    const r = driftReport(0, 'Knip Drift did not finish within 6m 0s and was cut off.')
    expect(r.verdict).toBe('unknown')
    expect(r.notes[0]).toContain('Knip Drift')
  })

  test('a red check beside a cut-off one stays red, in its own note', () => {
    const r = driftReport(
      1,
      '\nKnip Drift\nContract: docs/x.md:1\n\nKnip Drift did not finish within 6m 0s and was cut off.\n' +
        '\nDead Token Drift\nContract: docs/x.md:2\n\n  one token nobody reads\n'
    )
    expect(r.verdict).toBe('red')
    expect(r.checks).toEqual({ red: ['Dead Token Drift'], unknown: ['Knip Drift'] })
    expect(r.notes[0]).toBe('RED, a finding to fix: Dead Token Drift')
    expect(r.notes[1]).toContain('UNKNOWN, cut off at their deadline, so not green: Knip Drift')
  })
})

describe('notGreenLine', () => {
  test('names each red apart from each UNKNOWN', () => {
    expect(
      notGreenLine([
        { title: 'Format', verdict: 'green' },
        { title: 'Lint', verdict: 'red' },
        { title: 'Drift', verdict: 'red', checks: { red: ['Dead Token'], unknown: ['Knip'] } },
        { title: 'TypeScript', verdict: 'unknown' },
      ])
    ).toBe(
      '2 gate(s) RED: Lint; Drift: Dead Token. ' +
        '2 gate(s) UNKNOWN, to re-run alone: Drift: Knip; TypeScript.'
    )
  })

  test('says nothing when every gate is green or to confirm', () => {
    expect(
      notGreenLine([
        { title: 'Drift', verdict: 'green', checks: { red: [], unknown: [] } },
        { title: 'Commits', verdict: 'confirm' },
      ])
    ).toBeUndefined()
  })
})

describe('recheckOf', () => {
  test('a red drift step narrows to the checks that failed or were cut off', () => {
    const output = [
      'Component Renderer Drift',
      'Contract: docs/architecture/quality-gates.md:385',
      '',
      'Generated Assets Drift',
      'Contract: docs/architecture/quality-gates.md:283',
      '',
      'Generated Assets Drift did not finish within 9.5m and was cut off.',
    ].join('\n')
    const recheck = recheckOf({ id: 'drift', argv: ['bun', 'drift'] }, output, [])
    expect(recheck).toStartWith('Component Renderer Drift, Generated Assets Drift: each alone')
  })

  test('a red unit step narrows to the files that fail alone, else to the suite', () => {
    const step = { id: 'unit', argv: ['bun', 'run', 'test:unit'] }
    expect(recheckOf(step, '', ['a.test.ts', 'b.test.ts'])).toBe('bun test a.test.ts b.test.ts')
    expect(recheckOf(step, '', [])).toBe('bun run test:unit')
  })

  test('any other step is its own command, or its log when the file list is long', () => {
    expect(recheckOf({ id: 'knip', argv: ['bunx', 'knip'] }, '', [])).toBe('bunx knip')
    const files = Array.from({ length: 20 }, (_, i) => `f${i}.ts`)
    expect(recheckOf({ id: 'lint', argv: ['bun', ...files] }, '', [])).toContain('its log')
  })
})

describe('killedReport', () => {
  test('a step killed for want of memory is UNKNOWN, any other exit is judged as before', () => {
    expect(killedReport(137)?.verdict).toBe('unknown')
    expect(killedReport(137)?.notes.join(' ')).toContain('memory')
    expect(killedReport(1)).toBeUndefined()
    expect(killedReport(0)).toBeUndefined()
  })
})

describe('commitsVerdict', () => {
  test('a bumping lane commit asks for confirmation, it is not a red', () => {
    expect(commitsVerdict(0, ['feat(tables): add a view', 'chore: x'])).toBe('confirm')
    expect(commitsVerdict(0, ['chore(dev): a', 'docs: b'])).toBe('green')
    expect(commitsVerdict(1, ['chore(dev): a'])).toBe('red')
    expect(commitsVerdict(1, ['feat: a'])).toBe('red')
  })
})

describe('misclassifiedCommits', () => {
  test('a commit mixing product and other paths is red, and named', () => {
    const mixed = { subject: 'fix(tables): a', files: ['src/a.ts', 'eslint/b.ts'] }
    const notes = misclassifiedCommits([mixed, { subject: 'docs: b', files: ['docs/b.md'] }])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('fix(tables): a')
    expect(commitsVerdict(0, ['fix(tables): a'], notes)).toBe('red')
  })

  test('a bumping type with no product path is red', () => {
    expect(misclassifiedCommits([{ subject: 'feat: x', files: ['docs/b.md'] }])).toHaveLength(1)
  })

  test('a product commit that moves its specs is fine', () => {
    const files = ['src/a.ts', 'specs/a.spec.ts']
    expect(misclassifiedCommits([{ subject: 'fix(tables): a', files }])).toEqual([])
  })
})

describe('bumpingNotes', () => {
  test('names each bumping commit, or says none bumps', () => {
    expect(bumpingNotes(['chore(dev): a', 'docs: b'])).toEqual([
      '2 lane commit(s), none bumps the version',
    ])
    expect(bumpingNotes(['feat(tables): x'])).toEqual(['bumps the version: feat(tables): x'])
  })
})

describe('the pass itself', () => {
  test('waits for a slot before it runs, and closes naming reds apart from UNKNOWNs', () => {
    const source = readFileSync(join(import.meta.dir, 'gates-lane.ts'), 'utf8')
    const program = source.slice(source.indexOf('const program = '))
    const slot = program.indexOf('yield* waitForSlot')
    const run = program.indexOf('yield* runStep(')
    const close = program.indexOf('= notGreenLine(reports)')
    const recheck = program.indexOf('report.recheck')
    expect(slot).toBeGreaterThan(0)
    expect(run).toBeGreaterThan(slot)
    expect(close).toBeGreaterThan(run)
    expect(recheck).toBeGreaterThan(close)
  })
})
