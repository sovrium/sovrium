/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { listSpecCorpus } from '../lib/e2e-selection'
import {
  auditGate,
  gateLine,
  gateSelect,
  summarizeAudits,
  testsOfReport,
  type GateSelection,
} from './e2e-gate'

const corpus = listSpecCorpus()
const AT = new Date('2026-10-16T12:00:00Z')
const ANCESTOR = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)

const gate = (
  changedFiles: readonly string[] | undefined,
  overrides: { event?: string; message?: string; ancestor?: string; killSwitch?: string } = {}
): GateSelection =>
  gateSelect({
    ancestor: overrides.ancestor ?? ANCESTOR,
    head: HEAD,
    event: overrides.event ?? 'push',
    message: overrides.message ?? 'docs: x',
    killSwitch: overrides.killSwitch,
    changedFiles,
    corpus,
  })

describe('gateSelect — skip only when nothing but tooling changed', () => {
  test('a docs/tooling-only push is NONE, on push and on a pull request', () => {
    const files = [
      'docs/infrastructure/cicd/workflows.md',
      '.claude/rules/e2e-scope.md',
      'CLAUDE.md',
      'SPEC-PROGRESS.md',
      'eslint/layout.ts',
      'scripts/drift/check-layout.ts',
    ]
    expect(gate(files).verdict).toBe('none')
    expect(gate(files, { event: 'pull_request' }).verdict).toBe('none')
    expect(gate(files).reason).toContain('all 6 changed file(s) are tooling')
  })

  test('an empty diff (HEAD is the green tree) is NONE', () => {
    expect(gate([]).verdict).toBe('none')
  })

  test('ONE runtime file makes it FULL, whatever its class — narrowing is never enforced', () => {
    for (const file of [
      'src/application/use-cases/forms/coerce-empty-select.ts', // mapped: narrowing says NARROW
      'src/infrastructure/server/server.ts', // core
      'src/domain/models/app/x.test.ts', // ignored: no runtime change, still not tooling
      'specs/tables/table-api.spec.ts', // spec
      'scripts/lib/e2e-selection.ts', // the build's shared library
      'scripts/build/build.ts', // harness
      'scripts/release/e2e-gate.ts', // the gate itself
      'knip.config.ts', // root config
    ]) {
      expect({ file, v: gate(['docs/x.md', file]).verdict }).toEqual({ file, v: 'full' })
    }
  })

  test('the narrowing verdict is still computed for the audit', () => {
    const s = gate(['src/application/use-cases/forms/coerce-empty-select.ts'])
    expect(s.verdict).toBe('full')
    expect(s.narrowing).toBe('narrow')
    expect(s.selectedSpecs.every((x) => x.startsWith('specs/forms/'))).toBe(true)
    expect(gate(['src/infrastructure/server/server.ts']).narrowing).toBe('full')
  })

  test('FAIL OPEN: no ancestor, an unknown diff, an unknown event — FULL', () => {
    expect(gate(['docs/x.md'], { ancestor: '' }).verdict).toBe('full')
    expect(gate(['docs/x.md'], { ancestor: 'not-a-sha' }).verdict).toBe('full')
    expect(gate(undefined).verdict).toBe('full')
    expect(gate(['docs/x.md'], { event: '' }).verdict).toBe('full')
    expect(gate(['docs/x.md'], { event: 'pull_request_target' }).verdict).toBe('full')
  })

  test('a dispatch, a release commit and any other event run the full suite', () => {
    expect(gate(['docs/x.md'], { event: 'schedule' }).verdict).toBe('full')
    expect(gate(['docs/x.md'], { event: 'workflow_dispatch' }).verdict).toBe('full')
    expect(gate(['docs/x.md'], { message: 'release: publish' }).verdict).toBe('full')
  })

  test('the kill switch forces FULL', () => {
    expect(gate(['docs/x.md'], { killSwitch: 'off' }).verdict).toBe('full')
  })

  test('the classification line names the range, the classes and both verdicts', () => {
    const line = gateLine(gate(['docs/x.md', 'src/infrastructure/server/server.ts']))
    expect(line).toContain(`${ANCESTOR.slice(0, 10)}..${HEAD.slice(0, 10)}`)
    expect(line).toContain('tooling 1')
    expect(line).toContain('core 1')
    expect(line).toContain('verdict FULL')
    expect(line).toContain('narrowing would choose FULL')
  })
})

const report = {
  suites: [
    {
      file: 'forms/a.spec.ts',
      specs: [
        {
          file: 'forms/a.spec.ts',
          title: 'forms ok',
          tests: [{ status: 'expected', results: [{ duration: 60_000 }] }],
        },
      ],
      suites: [],
    },
    {
      file: 'tables/b.spec.ts',
      specs: [],
      suites: [
        {
          specs: [
            {
              file: 'tables/b.spec.ts',
              title: 'tables broke',
              tests: [
                { status: 'unexpected', results: [{ duration: 30_000 }, { duration: 30_000 }] },
              ],
            },
            {
              file: 'tables/b.spec.ts',
              title: 'tables flaky',
              tests: [{ status: 'flaky', results: [{ duration: 6000 }] }],
            },
          ],
        },
      ],
    },
  ],
}

const narrow = (selected: readonly string[]): GateSelection => ({
  ...gate(['src/application/use-cases/forms/coerce-empty-select.ts']),
  narrowing: 'narrow',
  selectedSpecs: selected,
})

describe('testsOfReport', () => {
  test('walks nested suites and normalises the path under specs/', () => {
    const tests = testsOfReport(report)
    expect(tests.map((t) => [t.file, t.status, t.ms])).toEqual([
      ['specs/forms/a.spec.ts', 'expected', 60_000],
      ['specs/tables/b.spec.ts', 'unexpected', 60_000],
      ['specs/tables/b.spec.ts', 'flaky', 6000],
    ])
  })
})

describe('auditGate — what narrowing would have missed', () => {
  const tests = testsOfReport(report)

  test('a failure outside a narrow selection is a MISS; a flaky one is counted apart', () => {
    const a = auditGate(narrow(['specs/forms/a.spec.ts']), tests, AT)
    expect(a.testsSelected).toBe(1)
    expect(a.misses).toEqual(['specs/tables/b.spec.ts › tables broke'])
    expect(a.flakyOutside).toBe(1)
    expect(a.minutes).toBe(2.1)
    expect(a.minutesSelected).toBe(1)
  })

  test('a failure inside the selection is not a miss', () => {
    expect(auditGate(narrow(['specs/tables/b.spec.ts']), tests, AT).misses).toEqual([])
  })

  test('a full narrowing selects everything and can never miss', () => {
    const a = auditGate({ ...narrow([]), narrowing: 'full' }, tests, AT)
    expect(a.testsSelected).toBe(3)
    expect(a.misses).toEqual([])
  })

  test('the summary over shard audits names every miss', () => {
    const s = summarizeAudits([
      auditGate(narrow(['specs/forms/a.spec.ts']), tests, AT),
      auditGate({ ...narrow([]), narrowing: 'full' }, tests, AT),
    ])
    expect(s).toContain('2 shard run(s); narrowing would choose: none 0, narrow 1, full 1')
    expect(s).toContain('MISSES (a test that failed outside the narrowed selection): 1')
    expect(s).toContain('miss: bbbbbbbbbb specs/tables/b.spec.ts › tables broke')
  })
})
