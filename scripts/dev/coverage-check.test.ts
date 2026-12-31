/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  COVERAGE_COLUMNS,
  COVERAGE_DRAFT_MARKER,
  coverageFigures,
  lastAudited,
  readCoverageRecord,
  weigh,
  type CoverageTableName,
} from '../lib/coverage-record'
import { runCanaries } from '../lib/drift/canaries'
import { markdownTable } from '../lib/markdown-table'
import { indexSpecs } from '../lib/spec-index'
import { coverageViolations, libraryViolations, type CoverageCheckContext } from './coverage-check'
import { COVERAGE_CANARIES, renderRecord, runCoverageFigures } from './coverage-figures'

/**
 * A synthetic category: every tool, feature and figure here is invented. The records
 * themselves are working notes, so no fixture copies one.
 */
type Rows = readonly (readonly string[])[]
type Tables = Readonly<Record<Exclude<CoverageTableName, 'figures' | 'duties'>, Rows>>
/** What a test may change of the record: its tables, the duties it adds, the header's line. */
type Changes = Partial<Tables> & { readonly duties?: Rows; readonly graded?: string }

const TEMPLATE_FILE = 'src/templates/kites/config/kites.yaml'
const BOTH = `SPEC-KITE-001 ${TEMPLATE_FILE}`

const TABLES: Tables = {
  tools: [
    ['kitely', 'Kitely', 'yes'],
    ['stringer', 'Stringer', 'yes'],
    ['windbook', 'Windbook', 'no'],
  ],
  sources: [
    ['S1', 'kitely', 'https://kitely.example/help', '2026-02-03'],
    ['S2', 'stringer', 'https://stringer.example/help', '2026-01-09'],
    ['S3', 'windbook', 'https://windbook.example/help', 'unread: asks for a sign-in'],
  ],
  problems: [
    ['P1', 'A torn kite is lent out again', 'kitely stringer', 'often'],
    ['P2', 'Nobody knows which string fits', 'windbook', 'rare'],
  ],
  jobs: [
    ['J1', 'Add a kite', 'Y', 'SPEC-KITE-001'],
    ['J2', 'Lend a kite', 'Y', 'SPEC-KITE-001'],
    ['J3', 'Take a kite back', 'Y', 'SPEC-KITE-002'],
    ['J4', 'Note a repair', 'Y', 'SPEC-KITE-002'],
    ['J5', 'See what is out', 'Y', 'SPEC-KITE-002'],
  ],
  // ID, Feature, Job, Tools, Src, Problems, Weight, Scope, Engine, Template, Import, Evidence, Gap
  features: [
    // Shared, T 3, B 2.
    [
      'DAT-01',
      'A list of kites',
      'J1',
      'kitely stringer windbook',
      'S1 S2 S3',
      'P1',
      '5',
      'shared',
      'F',
      'Y',
      'kitely stringer:p',
      BOTH,
      '—',
    ],
    // Shared, T 2, no problem, belongs to no job.
    [
      'VEW-01',
      'A map of launch sites',
      '—',
      'kitely stringer',
      'S1 S2',
      '—',
      '2',
      'shared',
      'F',
      'P',
      'n/a',
      BOTH,
      'no legend: unrecorded',
    ],
    // Extra, T 1, a rare problem adds nothing.
    [
      'REC-01',
      'A string length per kite',
      'J4',
      'windbook',
      'S3',
      'P2',
      '1',
      'extra',
      'P',
      'N',
      '—',
      'src/docs/kites.docs.md',
      'no unit: DEC-1',
    ],
    // Shared, only an operator can do it.
    [
      'OPS-01',
      'A flag when the server sleeps',
      '—',
      'stringer windbook',
      'S2 S3',
      '—',
      '2',
      'shared',
      'F',
      'N',
      'n/a',
      'SPEC-KITE-001',
      'host:lifecycle',
    ],
    [
      'OPS-02',
      'A builder of kites',
      '—',
      'kitely',
      'S1',
      '—',
      '—',
      'out',
      '—',
      '—',
      '—',
      '—',
      'out-of-scope:builder',
    ],
  ],
}

const block = (name: CoverageTableName, rows: Rows): string =>
  [
    `<!-- coverage:${name}:start -->`,
    markdownTable(COVERAGE_COLUMNS[name], rows),
    `<!-- coverage:${name}:end -->`,
  ].join('\n')

/** The record's text; its figures are the recomputed ones unless a test writes its own. */
const recordText = (changes: Changes = {}, figures?: Rows, draft = false): string => {
  const { duties, graded, ...tables } = changes
  const all = { ...TABLES, ...tables }
  const text = (lines: Rows): string =>
    [
      ...(draft ? [COVERAGE_DRAFT_MARKER] : []),
      '# Coverage record: kites',
      markdownTable(
        ['Item', 'Value'],
        [['Template', 'kites'], ...(graded === undefined ? [] : [['Graded template', graded]])]
      ),
      ...(['tools', 'sources', 'problems', 'jobs', 'features'] as const).map((name) =>
        block(name, all[name])
      ),
      block('figures', lines),
      ...(duties === undefined ? [] : [block('duties', duties)]),
    ].join('\n\n')
  return text(
    figures ??
      coverageFigures(readCoverageRecord(text([]))).map((figure) =>
        COVERAGE_COLUMNS.figures.map((column) => figure[column])
      )
  )
}

const CONTEXT: CoverageCheckContext = {
  slug: 'kites',
  specs: indexSpecs([
    "test('SPEC-KITE-001: x', () => {})\ntest('SPEC-KITE-002: y', () => {})\ntest.fixme('SPEC-KITE-009: z', () => {})",
  ]),
  vendors: [
    { name: 'Zephyr Suite', importTools: [] },
    { name: 'Fold', importTools: [], onlyAs: ['fold.example'] },
  ],
  exists: (path) =>
    ['src/templates/kites/', TEMPLATE_FILE, 'src/docs/kites.docs.md'].includes(path),
  specDirsOf: (slug) => [slug],
}

const refusals = (text: string): readonly string[] =>
  coverageViolations(readCoverageRecord(text), CONTEXT)

/** The record with one feature row's cells changed. */
const withFeature = (id: string, change: Readonly<Record<string, string>>): string =>
  recordText({
    features: TABLES.features.map((row) =>
      row[0] === id
        ? row.map((cell, index) => change[COVERAGE_COLUMNS.features[index] ?? ''] ?? cell)
        : row
    ),
  })

const withRow = (name: keyof Tables, index: number, row: readonly string[]): string =>
  recordText({ [name]: TABLES[name].map((old, at) => (at === index ? row : old)) })

const figuresOf = (text: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    coverageFigures(readCoverageRecord(text)).map((figure) => [
      figure.Figure,
      [figure.Value, figure['Points / total'], figure.Breakdown].join(' | '),
    ])
  )

describe('the figures', () => {
  test('are computed from the weights of the rows', () => {
    expect(figuresOf(recordText())).toEqual({
      'Engine coverage': '100% | 9 / 9 | F 3 · P 0 · N 0',
      // (5 + half of 2) over the shared rows less the host one.
      'Template coverage': '86% | 6 / 7 | Y 1 · P 1 · N 0 · host 1',
      'Core jobs': '100% | 5 / 5 | —',
      'Problems answered': '50% | 1 / 2 | missing P2',
      // Windbook has no import, so its two features owe nothing.
      'Import carry': '75% | 1.5 / 2 | kitely 1/1 · stringer 0.5/1',
      'Out of scope':
        '1 | 1 / 5 | builder 1 · catalogue 0 · workspaces 0 · sync 0 · trash 0 · hosting 0 · promise 0',
    })
  })

  test('while a core job has a dead end, a feature of no job earns nothing and still counts', () => {
    const figures = figuresOf(withRow('jobs', 3, ['J4', 'Note a repair', 'N', '—']))
    expect(figures['Template coverage']).toBe('71% | 5 / 7 | Y 1 · P 1 · N 0 · host 1')
    expect(figures['Core jobs']).toBe('80% | 4 / 5 | missing J4')
    expect(figures['Engine coverage']).toBe('100% | 9 / 9 | F 3 · P 0 · N 0')
  })

  test('over nothing read `—`', () => {
    const figures = figuresOf(recordText({ sources: [], problems: [], jobs: [], features: [] }))
    expect(figures['Engine coverage']).toBe('— | 0 / 0 | F 0 · P 0 · N 0')
    expect(figures['Core jobs']).toBe('— | 0 / 0 | —')
    expect(figures['Out of scope']).toStartWith('0 | 0 / 0 | builder 0')
  })

  test('a half percent rounds up', () => {
    // One partial row out of a weight of 100 is 0.5%.
    const rows = Array.from({ length: 50 }, (_, index) => [
      `DAT-${String(index + 1).padStart(2, '0')}`,
      'x',
      'J1',
      'kitely stringer',
      'S1 S2',
      '—',
      '2',
      'shared',
      index === 0 ? 'P' : 'N',
      'N',
      '—',
      '—',
      'unrecorded',
    ])
    expect(figuresOf(recordText({ features: rows }))['Engine coverage']).toBe(
      '1% | 1 / 100 | F 0 · P 1 · N 49'
    )
    const half = [...rows, ...rows].map((row, index) => [
      `VEW-${index}`,
      ...row.slice(1, 8),
      index === 0 ? 'P' : 'N',
      ...row.slice(9),
    ])
    expect(figuresOf(recordText({ features: half }))['Engine coverage']).toStartWith('1% | 1 / 200')
  })
})

/** The scope of a feature `count` of `studied` tools have. */
const scopeOf = (count: number, studied: number): string => {
  const keys = Array.from({ length: studied }, (_, index) => `t${index}`)
  const record = readCoverageRecord(
    recordText({
      tools: keys.map((key) => [key, key, 'no']),
      features: [
        [
          'DAT-01',
          'x',
          '—',
          keys.slice(0, count).join(' '),
          '—',
          '—',
          '0',
          'extra',
          'N',
          'N',
          '—',
          '—',
          '—',
        ],
      ],
    })
  )
  const [row] = record.features
  return row === undefined ? 'unread' : weigh(row, record).scope
}

describe('scope and weight', () => {
  test('shared is most of the tools studied: 2 of 3, 3 of 4, 3 of 5', () => {
    expect([scopeOf(2, 3), scopeOf(3, 4), scopeOf(3, 5)]).toEqual(['shared', 'shared', 'shared'])
    expect([scopeOf(1, 3), scopeOf(2, 4), scopeOf(2, 5)]).toEqual(['extra', 'extra', 'extra'])
  })
})

describe('coverageViolations', () => {
  test('a record that holds is refused nothing', () => {
    expect(refusals(recordText())).toEqual([])
  })

  test('the canaries agree with it', () => {
    expect(() =>
      runCanaries(
        'x',
        COVERAGE_CANARIES,
        (source) =>
          coverageViolations(readCoverageRecord(source), {
            ...CONTEXT,
            slug: 'canary',
            specs: indexSpecs(["test('CANARY-GREEN-001: x')", "test.fixme('CANARY-FIXME-001: x')"]),
            exists: () => true,
          }).length > 0
      )
    ).not.toThrow()
  })

  test.each([
    // Values and derived cells.
    ['a weight written by hand', 'DAT-01', { Weight: '4' }, 'Weight reads `4`'],
    ['a scope written by hand', 'REC-01', { Scope: 'shared' }, 'Scope reads `shared`'],
    ['an unknown engine grade', 'DAT-01', { Engine: 'X' }, 'Engine `X`'],
    ['an unknown template grade', 'DAT-01', { Template: 'F' }, 'Template `F`'],
    ['an unknown area', 'DAT-01', { ID: 'XYZ-01' }, 'known area'],
    ['an area out of order', 'DAT-01', { ID: 'OPS-09' }, 'the areas stay in order'],
    ['a repeated id', 'VEW-01', { ID: 'DAT-01' }, '`DAT-01` is used twice'],
    ['a blank cell', 'DAT-01', { Gap: '' }, 'Gap is blank'],
    // Undeclared names.
    ['a job no table declares', 'DAT-01', { Job: 'J9' }, 'Job `J9`'],
    ['two jobs', 'DAT-01', { Job: 'J1 J2' }, 'not one job'],
    ['a tool no table declares', 'DAT-01', { Tools: 'kitely ghost' }, 'Tools names `ghost`'],
    ['tools out of order', 'VEW-01', { Tools: 'stringer kitely' }, 'not in the order'],
    ['a source no table declares', 'DAT-01', { Src: 'S1 S2 S3 S9' }, 'Src names `S9`'],
    ['a tool with no source', 'DAT-01', { Src: 'S1 S2' }, 'no source of `windbook`'],
    ['a problem no table declares', 'DAT-01', { Problems: 'P9' }, 'Problems names `P9`'],
    [
      'a row nothing asks for',
      'REC-01',
      { Tools: '—', Src: '—', Problems: '—' },
      'answers no problem',
    ],
    // Vendors.
    [
      "a listed vendor's name",
      'DAT-01',
      { Feature: 'Kites from Zephyr Suite' },
      'names the vendor Zephyr Suite',
    ],
    [
      "a studied tool's name",
      'DAT-01',
      { Feature: 'A Stringer list' },
      'names the vendor Stringer',
    ],
    // Grades.
    ['a template above the engine', 'DAT-01', { Engine: 'P', Gap: 'x: DEC-1' }, 'above Engine'],
    [
      'a host row the template claims',
      'OPS-01',
      { Template: 'Y', Evidence: BOTH },
      "`host` row's Template is N",
    ],
    ['an unknown host family', 'OPS-01', { Gap: 'host:weather' }, '`host:weather`'],
    ['an unknown out-of-scope family', 'OPS-02', { Gap: 'out-of-scope:weather' }, 'one of builder'],
    ['a gap that says nothing', 'VEW-01', { Gap: '—' }, 'does not say what is missing'],
    ['a gap nothing records', 'VEW-01', { Gap: 'no legend' }, 'names no decision or story'],
    // Import.
    [
      'an import of a tool without the feature',
      'VEW-01',
      { Import: 'windbook' },
      'which Tools does not',
    ],
    ['an import nothing reads', 'REC-01', { Import: 'windbook' }, 'the import does not read'],
    // Evidence.
    ['no engine evidence', 'OPS-01', { Evidence: '—' }, 'Engine is F: Evidence owes'],
    [
      'no template evidence',
      'DAT-01',
      { Evidence: 'SPEC-KITE-001' },
      'Template is Y: Evidence owes',
    ],
    ['evidence on nothing', 'REC-01', { Engine: 'N' }, 'Engine is N, so Evidence'],
    ['a spec that is a fixme', 'OPS-01', { Evidence: 'SPEC-KITE-009' }, 'a test.fixme'],
    ['a spec that does not exist', 'OPS-01', { Evidence: 'SPEC-KITE-777' }, 'titles no test'],
    [
      'a file that does not exist',
      'DAT-01',
      { Evidence: `${BOTH} src/templates/kites/gone.yaml` },
      'not in the engine repository',
    ],
    [
      'a path that is no evidence',
      'OPS-01',
      { Evidence: 'SPEC-KITE-001 scripts/x.ts' },
      'which is no spec id',
    ],
  ] as const)('refuses %s', (_, id, change, message) => {
    expect(refusals(withFeature(id, change)).join('\n')).toContain(message)
  })

  test.each([
    [
      'an Import that is not yes or no',
      'tools',
      2,
      ['windbook', 'Windbook', 'maybe'],
      'not yes or no',
    ],
    [
      'a read that is no date',
      'sources',
      0,
      ['S1', 'kitely', 'https://kitely.example/', 'last week'],
      'neither a date',
    ],
    [
      'a source of an unknown tool',
      'sources',
      0,
      ['S1', 'ghost', 'https://g.example/', '2026-01-01'],
      'Tool `ghost`',
    ],
    ['an unknown frequency', 'problems', 1, ['P2', 'x', 'windbook', 'daily'], 'Frequency `daily`'],
    [
      'a job that works on no evidence',
      'jobs',
      0,
      ['J1', 'Add a kite', 'Y', '—'],
      'reads Y with no spec id',
    ],
    [
      'a job that works on a fixme',
      'jobs',
      0,
      ['J1', 'Add a kite', 'Y', 'SPEC-KITE-009'],
      'a test.fixme',
    ],
  ] as const)('refuses %s', (_, name, index, row, message) => {
    expect(refusals(withRow(name, index, row)).join('\n')).toContain(message)
  })

  test('refuses too few tools and too few or too many jobs', () => {
    expect(refusals(recordText({ tools: TABLES.tools.slice(0, 2) }))).toContain(
      'tools: 2 row(s), expected 3 to 5'
    )
    expect(refusals(recordText({ jobs: TABLES.jobs.slice(0, 4) }))).toContain(
      'jobs: 4 row(s), expected 5 to 7'
    )
  })

  test('refuses a figure that differs, naming the cell and what the tables give', () => {
    const figures = coverageFigures(readCoverageRecord(recordText())).map((figure) =>
      COVERAGE_COLUMNS.figures.map((column) => (figure[column] === '86%' ? '87%' : figure[column]))
    )
    expect(refusals(recordText({}, figures)).join('\n')).toContain(
      'Value reads `87%`, the tables give `86%`'
    )
    expect(refusals(recordText({}, figures.toReversed())).join('\n')).toContain(
      'figures: the lines are'
    )
  })

  test('refuses other columns, and a cell too many, without judging the rest', () => {
    const renamed = recordText().replace('| Works |', '| Done  |')
    expect(refusals(renamed)).toHaveLength(1)
    expect(refusals(renamed)[0]).toContain('coverage:jobs')
    expect(refusals(recordText().replace('A list of kites', 'A list | of kites'))[0]).toContain(
      '14 cell(s), expected 13'
    )
    expect(refusals(recordText().replace('<!-- coverage:tools:end -->', ''))[0]).toContain(
      'coverage:tools'
    )
  })

  test('rows not graded yet are one refusal, not one per cell', () => {
    const ungraded = withFeature('DAT-01', {
      Engine: '—',
      Template: '—',
      Import: '—',
      Evidence: '—',
      Gap: '—',
    })
    expect(refusals(ungraded)).toEqual([
      '1 of 5 feature(s) not graded yet, from DAT-01: the figures are compared once every row is',
    ])
  })

  test("an everyday word that is also a vendor's name passes in a feature", () => {
    expect(refusals(withFeature('DAT-01', { Feature: 'Fold a kite away' }))).toEqual([])
    expect(refusals(withFeature('DAT-01', { Feature: 'Sync with fold.example' })).join()).toContain(
      'vendor Fold'
    )
  })

  test('a draft may have empty tables, a final record may not', () => {
    const empty = { sources: [], problems: [], jobs: [], features: [] }
    expect(refusals(recordText(empty, undefined, true))).toEqual([])
    expect(refusals(recordText(empty)).length).toBe(4)
  })
})

/** The kite record with its `out` row promised away. */
const promised = (gap: string, change: Readonly<Record<string, string>> = {}): string =>
  withFeature('OPS-02', { Gap: gap, ...change })

describe('the `promise` family', () => {
  const GAP = 'out-of-scope:promise; PROMISE-1: instead, a paper list'

  test('is accepted with a decision and what the app does instead, and is counted', () => {
    expect(refusals(promised(GAP))).toEqual([])
    expect(refusals(promised('out-of-scope:promise; DEC-12: instead, a paper list'))).toEqual([])
    expect(figuresOf(promised(GAP))['Out of scope']).toBe(
      '1 | 1 / 5 | builder 0 · catalogue 0 · workspaces 0 · sync 0 · trash 0 · hosting 0 · promise 1'
    )
  })

  test.each([
    ['a core job', GAP, { Job: 'J2' }, 'never covers a core job'],
    ['no decision', 'out-of-scope:promise; a paper list', {}, 'no written decision'],
    ['a decision and no words', 'out-of-scope:promise; PROMISE-1', {}, 'instead of what'],
  ] as const)('refuses one with %s', (_, gap, change, message) => {
    const found = refusals(promised(gap, change))
    expect(found).toHaveLength(1)
    expect(found[0]).toContain(message)
  })

  test('refuses a bare one for both the decision and the words', () => {
    expect(refusals(promised('out-of-scope:promise'))).toHaveLength(2)
  })

  test('another family may still belong to a job', () => {
    expect(refusals(withFeature('OPS-02', { Job: 'J2' }))).toEqual([])
  })
})

/** An official page, beside the pages of the tools. */
const sources = [...TABLES.sources, ['S4', '—', 'https://law.example/kites', '2026-01-20']]

const DUTY = ['DUTY-01', 'Say who lends the kite', 'FR', 'S4', 'Y', 'Printed on every slip']
const OWED = [
  'DUTY-02',
  'Keep the slips ten years',
  'FR EU',
  'S4; read once',
  'N',
  'No rule keeps them',
]

/** The first duty with one cell changed. */
const withDuty = (index: number, cell: string): string =>
  recordText({ sources, duties: [DUTY.map((old, at) => (at === index ? cell : old))] })

describe('the duties table', () => {
  test('adds one line to the figures and moves no other', () => {
    const { Duties, ...others } = figuresOf(recordText({ sources, duties: [DUTY, OWED] }))
    expect(Duties).toBe('50% | 1 / 2 | missing DUTY-02')
    expect(others).toEqual(figuresOf(recordText()))
    expect(figuresOf(recordText({ sources, duties: [DUTY] }))['Duties']).toBe('100% | 1 / 1 | —')
  })

  test('an unmet duty is no refusal of the record', () => {
    expect(refusals(recordText({ sources, duties: [DUTY, OWED] }))).toEqual([])
  })

  test('a figures block without its line is refused', () => {
    const six = coverageFigures(readCoverageRecord(recordText())).map((figure) =>
      COVERAGE_COLUMNS.figures.map((column) => figure[column])
    )
    expect(refusals(recordText({ sources, duties: [DUTY] }, six)).join()).toContain(
      'Out of scope, Duties'
    )
  })

  test.each([
    ['another id', 0, 'D1', 'a duty ID is'],
    ['the id of another row', 0, 'DAT-01', '`DAT-01` is used twice'],
    ['no duty', 1, '—', 'what the law asks'],
    ['a country in words', 2, 'France', 'Country `France`'],
    ['a source no table declares', 3, 'S9', '`S9`, which is not a source'],
    ['no source', 3, '—', 'Source `—` is not source ids'],
    ['a key of the study', 3, 'C1', 'Source `C1` is not source ids'],
    ["a tool's page", 3, 'S1', 'a page of `kitely` and not an official one'],
    ['a source twice', 3, 'S4 S4', 'names `S4` twice'],
    ['a note with no source', 3, 'heard of', 'is not source ids'],
    ['a half-met duty', 4, 'P', 'Met `P`'],
    ['nothing on how it is held', 5, '—', 'neither how it is held'],
    ['a blank cell', 5, '', 'is blank'],
  ] as const)('refuses %s', (_, index, cell, message) => {
    expect(refusals(withDuty(index, cell)).join('\n')).toContain(message)
  })

  test('an official page is no evidence that a tool has a feature, and ages the record', () => {
    const cited = TABLES.features.map((row) =>
      row[0] === 'DAT-01' ? row.map((cell) => (cell === 'S1 S2 S3' ? 'S1 S2 S3 S4' : cell)) : row
    )
    expect(refusals(recordText({ sources, features: cited }))).toEqual([
      expect.stringContaining('Src names `S4`, an official page'),
    ])
    const old = [...TABLES.sources, ['S4', '—', 'https://law.example/kites', '2025-06-01']]
    expect(lastAudited(readCoverageRecord(recordText({ sources: old })))).toBe('2025-06-01')
  })

  test('there and empty it is refused, except in a draft; with one marker it does not read', () => {
    expect(refusals(recordText({ sources, duties: [] }))).toEqual([
      'duties: 0 row(s), expected at least one',
    ])
    expect(refusals(recordText({ sources, duties: [] }, undefined, true))).toEqual([])
    expect(
      refusals(recordText({ sources, duties: [DUTY] }).replace('<!-- coverage:duties:end -->', ''))
    ).toEqual([expect.stringContaining('coverage:duties')])
  })
})

describe('the graded template', () => {
  /** The evidence of a template that still has another name: its directory, and its spec family. */
  const OLD_FILE = 'src/templates/kitely-rentals/config/kites.yaml'
  const elsewhere: CoverageCheckContext = {
    ...CONTEXT,
    specs: indexSpecs([
      "test('SPEC-KITE-001: x', () => {})\ntest('SPEC-KITE-002: y', () => {})\ntest('APP-TEMPLATE-KITELY-001: z', () => {})",
    ]),
    exists: (path) =>
      ['src/templates/kitely-rentals/', OLD_FILE, 'src/docs/kites.docs.md'].includes(path),
    specDirsOf: (slug) => (slug === 'kitely-rentals' ? ['kitely'] : [slug]),
  }
  const features = TABLES.features.map((row) =>
    row.map((cell) =>
      cell === BOTH
        ? row[0] === 'DAT-01'
          ? `SPEC-KITE-001 ${OLD_FILE}`
          : 'SPEC-KITE-001 APP-TEMPLATE-KITELY-001'
        : cell
    )
  )
  const judged = (graded?: string): readonly string[] =>
    coverageViolations(
      readCoverageRecord(recordText({ features, ...(graded === undefined ? {} : { graded }) })),
      elsewhere
    )

  test('named in the header, gives the directory and the spec-id family', () => {
    expect(judged('kitely-rentals')).toEqual([])
  })

  test('not named, or named wrong, is one refusal and not one per row', () => {
    expect(judged()).toEqual([
      '2 row(s) grade a template, and src/templates/kites/ is not in the engine repository: ' +
        'the header says which one was graded, `| Graded template | <slug> |`',
    ])
    expect(judged('kitely')).toEqual([
      'Graded template: `kitely` has no src/templates/kitely/ in the engine repository',
    ])
    expect(judged('../kites')).toHaveLength(1)
  })

  test("another template's evidence is refused once the graded one is known", () => {
    const found = coverageViolations(readCoverageRecord(recordText({ graded: 'kitely-rentals' })), {
      ...elsewhere,
      exists: () => true,
    })
    expect(found.join('\n')).toContain(
      'owes a path under src/templates/kitely-rentals/ or a GREEN APP-TEMPLATE-KITELY- id'
    )
  })

  test('the line is read in the header only', () => {
    const below = `${recordText()}\n\n| Graded template | ghost |\n`
    expect(readCoverageRecord(below).gradedTemplate).toBeUndefined()
  })
})

describe('the read-out', () => {
  test('says the status and when it was last audited: the oldest read', () => {
    const record = readCoverageRecord(recordText())
    expect(lastAudited(record)).toBe('2026-01-09')
    expect(renderRecord('kites', record)).toStartWith(
      'kites: final, 5 feature(s) (the method asks for 40 to 150), last audited 2026-01-09'
    )
  })

  test('nothing to read is an error, never a pass', () => {
    const printed: string[] = []
    const print = (text: string) => printed.push(text)
    expect(runCoverageFigures([], print)).toBe(2)
    expect(runCoverageFigures([`${import.meta.dir}/no-such-directory`, '--check'], print)).toBe(2)
    expect(runCoverageFigures([import.meta.dir], print)).toBe(2)
  })
})

/** A library index holding these rows. */
const library = (rows: Rows): string =>
  [
    '<!-- library:table:start -->',
    markdownTable(
      ['Template', 'Status', 'Job', 'Features', 'Can replace', 'Default for', 'Score'],
      rows
    ),
    '<!-- library:table:end -->',
  ].join('\n')

/** One row of it, with its status and the tools it is the default of. */
const libraryRow = (slug: string, defaults: string, status = 'planned'): readonly string[] => [
  slug,
  status,
  'Lend kites',
  'a; b',
  'kitely stringer',
  defaults,
  '—',
]

/** The index judged with these records beside it. */
const judgeLibrary = (
  rows: Rows,
  records: Readonly<Record<string, string>> = {}
): readonly string[] =>
  libraryViolations(library(rows), (slug) =>
    records[slug] === undefined ? undefined : readCoverageRecord(records[slug])
  )

describe('libraryViolations', () => {
  test('a template is ready only on a finished record with every duty met', () => {
    const ready = [libraryRow('kites', '—', 'ready')]
    const why = (record: string) => judgeLibrary(ready, { kites: record }).join('\n')
    expect(why(recordText())).toBe('')
    expect(why(recordText({ sources, duties: [DUTY] }))).toBe('')
    expect(why(recordText({ sources, duties: [DUTY, OWED] }))).toContain('is not met: DUTY-02')
    expect(why(recordText({}, undefined, true))).toContain('is a draft')
    expect(why('# Nothing')).toContain('does not read')
    expect(judgeLibrary(ready).join()).toContain('no coverage record')
    // Only the mark asks for it.
    const built = [libraryRow('kites', '—', 'built')]
    expect(judgeLibrary(built, { kites: recordText({ sources, duties: [OWED] }) })).toEqual([])
    expect(judgeLibrary(built)).toEqual([])
  })

  test('two templates may replace a tool, one only is its default', () => {
    expect(judgeLibrary([libraryRow('kites', 'kitely'), libraryRow('loans', 'stringer')])).toEqual(
      []
    )
    expect(
      judgeLibrary([libraryRow('kites', 'kitely'), libraryRow('loans', 'stringer kitely')])
    ).toEqual(['`kitely` is in `Default for` of kites and loans: a tool has one default template'])
  })

  test('refuses an unknown status, a repeated template and a table that is not there', () => {
    expect(judgeLibrary([libraryRow('kites', '—', 'soon')]).join()).toContain('Status `soon`')
    expect(judgeLibrary([libraryRow('kites', '—'), libraryRow('kites', '—')]).join()).toContain(
      'two rows'
    )
    expect(libraryViolations('# Library', () => undefined)).toHaveLength(1)
  })
})
