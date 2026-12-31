/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parsePerfArgs } from './perf-args'
import {
  UNKNOWN_COMMIT,
  buildReport,
  commitLabelOf,
  describeOverRequests,
  harnessErrors,
  loadGateRefusals,
  parseRows,
  renderSummary,
  rowProblems,
  type PerfRow,
} from './perf-report'

const row = (overrides: Partial<PerfRow>): PerfRow => ({
  shape: 'portal-islands',
  scenario: 'load',
  dialect: 'sqlite',
  mode: 'timed',
  runtime: 'binary',
  machine: 'host',
  metric: 'ttfb-p50',
  value: 60,
  unit: 'ms',
  ...overrides,
})

const plan = (argv: readonly string[]) => {
  const parsed = parsePerfArgs(argv)
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed.plan
}

describe('parseRows', () => {
  test('reads JSON lines and skips blank ones', () => {
    const rows = parseRows(
      `${JSON.stringify(row({}))}\n\n${JSON.stringify(row({ value: null }))}\n`
    )
    expect(rows).toHaveLength(2)
    expect(rows[1]?.value).toBeNull()
  })

  test('a malformed line is a broken instrument, named by its number', () => {
    expect(() => parseRows(`${JSON.stringify(row({}))}\n{"shape":1}`)).toThrow('perf row 2')
  })
})

describe('rowProblems', () => {
  test('a shape or engine with no row is named', () => {
    const problems = rowProblems(plan(['--timed', '--dialects', 'sqlite,postgres']), [row({})])
    expect(problems.some((p) => p.includes('control on sqlite'))).toBe(true)
    expect(problems.some((p) => p.includes('portal-islands on postgres'))).toBe(true)
  })

  test('mixed runtimes are refused', () => {
    const rows = [
      row({ shape: 'control' }),
      row({ shape: 'crm-readmodel' }),
      row({ runtime: 'source' }),
    ]
    expect(rowProblems(plan(['--timed']), rows)).toContain(
      'rows mix the binary and source runtimes'
    )
  })
})

describe('the machine every row names', () => {
  test('a row without its machine is a broken instrument', () => {
    const { machine: _machine, ...bare } = row({})
    expect(() => parseRows(JSON.stringify(bare))).toThrow('perf row 1')
  })

  test('a host row in a reference-machine run is refused, and the reverse', () => {
    const reference = plan(['--timed', '--reference-machine', '--shape', 'control'])
    expect(rowProblems(reference, [row({ shape: 'control' })])).toContain(
      '1 row(s) were not measured on the reference-2vcpu-4gb machine'
    )
    expect(
      rowProblems(plan(['--timed', '--shape', 'control']), [
        row({ shape: 'control', machine: 'reference-2vcpu-4gb' }),
      ])
    ).toContain('1 row(s) were not measured on the host machine')
    expect(
      rowProblems(reference, [row({ shape: 'control', machine: 'reference-2vcpu-4gb' })])
    ).toEqual([])
  })

  test('the report and its summary say which machine measured it', () => {
    const report = buildReport({
      plan: plan(['--counts', '--reference-machine', '--shape', 'control']),
      rows: [row({ shape: 'control', machine: 'reference-2vcpu-4gb' })],
      commit: 'abc1234',
      now: new Date('2026-12-12T00:00:00Z'),
    })
    expect(report.machine).toBe('reference-2vcpu-4gb')
    expect(renderSummary(report)).toContain('- Machine: **reference-2vcpu-4gb**')
    const host = buildReport({
      plan: plan(['--counts', '--shape', 'control']),
      rows: [row({ shape: 'control' })],
      commit: 'abc1234',
      now: new Date('2026-12-12T00:00:00Z'),
    })
    expect(renderSummary(host)).toContain('not the reference figure')
  })
})

describe('renderSummary', () => {
  test('a timing reads against the control of the same run, a null as not reached', () => {
    const rows = [
      row({ shape: 'control', value: 20 }),
      row({ value: 60 }),
      row({ scenario: 'two-contexts', metric: 'write-to-visible', value: null }),
    ]
    const report = buildReport({
      plan: plan(['--timed', '--shape', 'control', '--shape', 'portal-islands']),
      rows,
      commit: 'abc1234',
      now: new Date('2026-11-24T00:00:00Z'),
    })
    const summary = renderSummary(report)
    expect(summary).toContain('| load | ttfb-p50 | 60 ms (3.0× control) |')
    expect(summary).toContain('| two-contexts | write-to-visible | not reached |')
    expect(summary).toContain('Never compare them with another run')
  })

  test('a source run says it is not a reported number', () => {
    const report = buildReport({
      plan: plan(['--shape', 'control', '--source']),
      rows: [
        row({
          shape: 'control',
          mode: 'counts',
          runtime: 'source',
          unit: 'bytes',
          value: 2048,
          metric: 'html-bytes',
        }),
      ],
      commit: 'abc1234',
      now: new Date('2026-11-24T00:00:00Z'),
    })
    expect(report.runtime).toBe('source')
    expect(renderSummary(report)).toContain('not a reported number')
    expect(renderSummary(report)).toContain('2.0 KiB')
  })
})

describe('the load gate and unknown values', () => {
  test('an n/a value is said as such, never as 0 or not reached', () => {
    expect(parseRows(JSON.stringify(row({ value: null, unit: 'n/a' })))).toHaveLength(1)
    const report = buildReport({
      plan: plan(['--timed', '--shape', 'load-people']),
      rows: [
        row({
          shape: 'load-people',
          scenario: 's5',
          metric: 'db-wait-statement-ms',
          value: null,
          unit: 'n/a',
        }),
      ],
      commit: 'abc1234',
      now: new Date('2026-12-11T00:00:00Z'),
      loadGate: 10,
    })
    const summary = renderSummary(report)
    expect(summary).toContain('| s5 | db-wait-statement-ms | n/a |')
    expect(summary).toContain('at or under 10')
  })

  test('a window the gate refused is named at the head of the summary', () => {
    const rows = [
      row({
        shape: 'load-people',
        scenario: 's5-200-people@100000',
        metric: 'load-gate-refused',
        value: 1,
        unit: 'count',
      }),
      row({
        shape: 'load-people',
        scenario: 'shape@100000',
        metric: 'load-gate-refused',
        value: 1,
        unit: 'count',
      }),
    ]
    expect(loadGateRefusals(rows)).toEqual([
      'load-people on sqlite: s5-200-people@100000 (load-gate-refused)',
      'load-people on sqlite: shape@100000 (load-gate-refused)',
    ])
    const report = buildReport({
      plan: plan(['--timed', '--shape', 'load-people']),
      rows,
      commit: 'abc1234',
      now: new Date('2026-12-11T00:00:00Z'),
    })
    expect(renderSummary(report)).toContain('REFUSED BY THE LOAD GATE (2)')
  })
})

describe('commitLabelOf', () => {
  test('keeps the abbreviated hash git printed', () => {
    expect(commitLabelOf('abc1234def\n')).toBe('abc1234def')
  })

  test('a git call that failed or timed out is recorded as unknown, never thrown', () => {
    expect(commitLabelOf(undefined)).toBe(UNKNOWN_COMMIT)
    expect(commitLabelOf('')).toBe(UNKNOWN_COMMIT)
  })

  test('anything that is not a hash is unknown', () => {
    expect(commitLabelOf('warning: unable to access the object store')).toBe(UNKNOWN_COMMIT)
    expect(commitLabelOf('HEAD')).toBe(UNKNOWN_COMMIT)
  })
})

/** One scenario's line of the request-list file, as the specs write it. */
const requestList = (scenario: string, dialect: string, urls: readonly string[]) =>
  JSON.stringify({
    shape: 'portal-islands',
    scenario,
    dialect,
    ...(scenario === 'back-forward' ? { notes: { revisit: 'swapped' } } : {}),
    requests: urls.map((url, index) => ({
      seq: index * 2 + 1,
      startMs: index * 10,
      endMs: index * 10 + 5,
      method: 'GET',
      url,
      kind: 'records',
      status: 200,
      sql: 5,
    })),
    sockets: [{ seq: 2, atMs: 4, url: '/api/realtime/connection' }],
  })

describe('describeOverRequests', () => {
  const lines = [
    requestList('back-forward', 'sqlite', [
      '/api/tables/tasks/records',
      '/api/tables/tasks/records',
    ]),
    requestList('back-forward', 'postgres', ['/api/tables/tasks/records']),
    requestList('revisit', 'sqlite', ['/api/reads']),
    '{"shape": "cut short',
  ].join('\n')

  test('names nothing when no value is over', () => {
    expect(describeOverRequests([], lines)).toEqual([])
  })

  test('lists a scenario once for several metrics over, in the browser order', () => {
    const out = describeOverRequests(
      [
        'portal-islands/back-forward/sqlite/api-requests',
        'portal-islands/back-forward/sqlite/records-reads',
      ],
      lines
    )
    expect(out).toEqual([
      '  requests of portal-islands/back-forward/sqlite (2, static files left out; revisit: swapped):',
      '    +0ms..5 GET /api/tables/tasks/records [records] 200, sql 5',
      '    +4ms connection opened /api/realtime/connection',
      '    +10ms..15 GET /api/tables/tasks/records [records] 200, sql 5',
    ])
  })

  test('says so when the scenario kept no list', () => {
    expect(describeOverRequests(['portal-islands/load/sqlite/html-bytes'], lines)).toEqual([
      '  requests of portal-islands/load/sqlite: none recorded (the scenario keeps no list)',
    ])
  })
})

/** A load-shape row at `scenario`. */
const at = (scenario: string, metric: string, value: number | null = 1): PerfRow =>
  row({ shape: 'load-wide-table', scenario, mode: 'counts', metric, value, unit: 'count' })

describe('harnessErrors', () => {
  test('a refused boot is named, with the size that measured nothing', () => {
    const rows = [
      at('boot@1000', 'boot-ms', 900),
      at('projects-list@1000', 'sql-count', 3),
      at('boot@100000', 'loadavg-start', 2),
      at('boot@100000', 'boot-error'),
    ]
    expect(harnessErrors(rows)).toEqual([
      'load-wide-table on sqlite: boot-error at boot@100000 (nothing measured at that size)',
    ])
    const summary = renderSummary(
      buildReport({
        plan: plan(['--counts', '--shape', 'load-wide-table']),
        rows,
        commit: 'abc1234',
        now: new Date(0),
      })
    )
    expect(summary).toContain('## HARNESS ERRORS (1)')
    expect(summary).toContain('boot-error at boot@100000')
  })

  test('an error beside measured values of its size carries no note; a zero or a measurement is no error', () => {
    const rows = [
      at('api-list-1@1000', 'sql-count', 2),
      at('restart-with-data@1000', 'boot-error'),
      at('shape@1000', 'body-error', 0),
      at('projects-list@1000', 'status', 200),
    ]
    expect(harnessErrors(rows)).toEqual([
      'load-wide-table on sqlite: boot-error at restart-with-data@1000',
    ])
  })
})
