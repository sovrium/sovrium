/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  boardFolderProblems,
  DEFAULT_PARITY_CLOCK,
  gateLine,
  datasetGroupsOf,
  mergeStructures,
  parseFailures,
  parseParityArgs,
  planBoardCommands,
  planLiveCommands,
  readBoardFolder,
  renderEnvFile,
  renderRunReadme,
  verdictsOf,
} from './parity-console-plan'

/** The two flags every measuring run needs, then the ones a test is about. */
const runArgs = (...extra: readonly string[]): readonly string[] => [
  ...['--date', '2026-10-16', '--boards', '/b'],
  ...extra,
]

describe('parseParityArgs', () => {
  test('needs a date unless serving; defaults the board clock', () => {
    expect(() => parseParityArgs([])).toThrow(/--date/)
    expect(() => parseParityArgs(['--date', '16-10-2026'])).toThrow(/--date/)
    const args = parseParityArgs([
      '--date',
      '2026-10-16b',
      '--boards',
      '/b',
      '--only',
      'main',
      '--only=c1',
    ])
    expect(args.clock).toBe(DEFAULT_PARITY_CLOCK)
    expect(args.only).toEqual(['main', 'c1'])
    expect(parseParityArgs(['--serve', '--skip-setup']).skipSetup).toBe(true)
  })

  test('needs the boards folder unless serving, and says why it is asked for', () => {
    expect(() => parseParityArgs(['--date', '2026-10-16'])).toThrow(
      /--boards <dir> is required.*not part of this repository/
    )
    expect(parseParityArgs(runArgs()).boards).toBe('/b')
    expect(parseParityArgs(['--serve']).boards).toBe('')
  })

  test('refuses an unknown flag and a clock without an offset', () => {
    expect(() => parseParityArgs(runArgs('--fast'))).toThrow(/unknown/)
    expect(() => parseParityArgs(runArgs('--clock', '2026-10-15T10:00'))).toThrow(/offset/)
  })
})

const MAP = {
  pairs: {
    main: { board: 'Main.dc.html', route: '/_admin', viewport: [1440, 876], signIn: 'admin' },
    c1: { board: 'C1.dc.html', route: '/_admin/c', viewport: [1440, 876], signIn: 'admin' },
    s5: {
      board: 'S5.dc.html',
      route: '/_admin',
      viewport: [1440, 876],
      signIn: 'admin',
      dataset: 'seed-only',
    },
    r3: { board: 'R3.dc.html', route: '/_admin/r', viewport: [1440, 876], dataset: 'empty' },
    s6: { board: 'S6.dc.html', route: '/_admin', 'live-only': true, reason: 'a fault' },
  },
}

describe('datasetGroupsOf', () => {
  test('one boot per dataset the selection needs, in run order', () => {
    const groups = datasetGroupsOf(MAP, { only: [], datasets: undefined })
    expect(groups).toEqual([
      { dataset: 'seeded', slugs: ['main', 'c1'] },
      { dataset: 'seed-only', slugs: ['s5'] },
      { dataset: 'empty', slugs: ['r3'] },
    ])
  })

  test('narrows by --only and --datasets, and refuses a slug it cannot measure', () => {
    expect(datasetGroupsOf(MAP, { only: ['r3', 'main'], datasets: undefined })).toEqual([
      { dataset: 'seeded', slugs: ['main'] },
      { dataset: 'empty', slugs: ['r3'] },
    ])
    expect(datasetGroupsOf(MAP, { only: [], datasets: ['empty'] })).toEqual([
      { dataset: 'empty', slugs: ['r3'] },
    ])
    expect(() => datasetGroupsOf(MAP, { only: ['s6'], datasets: undefined })).toThrow(/s6/)
  })

  test('--skip-setup and --empty are dataset filters; --datasets refuses an unknown one', () => {
    expect(parseParityArgs(runArgs('--skip-setup')).datasets).toEqual(['seed-only'])
    expect(parseParityArgs(runArgs('--empty')).datasets).toEqual(['empty'])
    expect(parseParityArgs(runArgs()).datasets).toBeUndefined()
    expect(() => parseParityArgs(runArgs('--datasets', 'big'))).toThrow(/big/)
  })
})

describe('the boards folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-parity-boards-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const frame = { w: 1440, h: 900 }
  const frames = {
    'Main.dc.html': frame,
    'C1.dc.html': frame,
    'S5.dc.html': frame,
    'R3.dc.html': frame,
    'S6.dc.html': frame,
  }
  const folder = { files: Object.keys(frames), frames }
  const slugs = ['main', 'c1', 's5', 'r3']

  test('is read as its board files and the frames its canvas.json declares', () => {
    const dir = join(root, 'boards')
    mkdirSync(dir)
    expect(() => readBoardFolder(dir)).toThrow(/holds no \*\.dc\.html/)
    writeFileSync(join(dir, 'Main.dc.html'), '')
    expect(() => readBoardFolder(dir)).toThrow(/holds no canvas\.json/)
    writeFileSync(join(dir, 'canvas.json'), '{}')
    expect(() => readBoardFolder(dir)).toThrow(/declares no `boards`/)
    writeFileSync(join(dir, 'canvas.json'), JSON.stringify({ boards: { 'Main.dc.html': frame } }))
    expect(readBoardFolder(dir)).toEqual({
      files: ['Main.dc.html'],
      frames: { 'Main.dc.html': frame },
    })
  })

  test('absent, is refused with the reason', () => {
    expect(() => readBoardFolder(join(root, 'absent'))).toThrow(
      /does not exist.*not part of this repository/
    )
  })

  test('agrees with a map whose viewports are its frames less the annotation strip', () => {
    expect(boardFolderProblems(MAP, folder, slugs)).toEqual([])
  })

  test('names a missing board, a board no pair names, a wrong size and an unsized board', () => {
    const { 'C1.dc.html': _, ...unsized } = frames
    expect(
      boardFolderProblems(
        MAP,
        {
          files: [...folder.files.filter((f) => f !== 'S5.dc.html'), 'New.dc.html'],
          frames: { ...unsized, 'R3.dc.html': { w: 390, h: 844 } },
        },
        slugs
      )
    ).toEqual([
      'C1.dc.html has no frame in canvas.json',
      'pair `s5`: no S5.dc.html in the boards folder',
      'pair `r3`: viewport 1440x876, but R3.dc.html draws 390x820',
      'New.dc.html is named by no pair of the map',
    ])
  })

  test('holds only the pairs a run selected, and never the size of a cropped one', () => {
    const only = { files: ['Main.dc.html'], frames }
    expect(boardFolderProblems(MAP, only, ['main'])).toEqual([])
    const cropped = { pairs: { main: { ...MAP.pairs.main, frame: 0, crop: 'aside' } } }
    const small = { files: ['Main.dc.html'], frames: { 'Main.dc.html': { w: 900, h: 900 } } }
    expect(boardFolderProblems(cropped, small, ['main'])).toEqual([])
  })
})

describe('the plan', () => {
  const args = parseParityArgs(runArgs('--only', 'main'))
  const live = planLiveCommands({
    args,
    baseUrl: 'http://localhost:1',
    scratch: '/s',
    runDir: 'docs/x/2026-10-16',
    group: { dataset: 'seeded', slugs: ['main'] },
  })
  const board = planBoardCommands({
    args,
    scratch: '/s',
    runDir: 'docs/x/2026-10-16',
    slugs: ['main'],
  })
  const all = [...board.before, ...live, ...board.after]
  const argv = (step: string): string => all.find((c) => c.step === step)?.argv.join(' ') ?? ''

  test('runs the templates runbook, the gates after their captures', () => {
    expect(all.map((c) => c.step)).toEqual([
      'boards',
      'floor-a',
      'floor-b',
      'live',
      'G3',
      'target',
      'floor',
      'G1 G2 G4',
    ])
    expect(all.filter((c) => c.gate).map((c) => c.step)).toEqual(['G3', 'floor', 'G1 G2 G4'])
  })

  test('every capture names a failures file; the live side carries its dataset', () => {
    for (const c of all.filter((x) => !x.gate && x.step !== 'boards'))
      expect(c.argv.join(' ')).toContain(`--failures-out ${c.failuresOut ?? '?'}`)
    expect(argv('live')).toContain('--dataset seeded')
    expect(argv('live')).toContain('--env /s/parity-seeded.env')
    expect(argv('G3')).toContain('--out /s/structure-seeded.json')
  })

  test('carries the closing-rule flags and the --only filter everywhere', () => {
    expect(argv('boards')).toContain('--boards-from /b --console-frames')
    expect(argv('G1 G2 G4')).toContain('--require-equal-height --require-align')
    expect(argv('G3')).toContain('--diff --drawn-only')
    expect(argv('target')).toContain('--require-board-fonts')
    for (const c of all.slice(1)) expect(c.argv.join(' ')).toContain('--only main')
  })
})

describe('failed captures and the merged structure', () => {
  test('parses the capture lines, keeping an unparsed one whole', () => {
    const failures = parseFailures(
      ['r2 (light): click timed out\nstack', 'garbled'],
      'floor-a',
      'seeded'
    )
    expect(failures[0]).toEqual({
      slug: 'r2',
      scheme: 'light',
      step: 'floor-a',
      dataset: 'seeded',
      reason: 'click timed out',
    })
    expect(failures[1]?.reason).toBe('garbled')
  })

  test('merges G3 per dataset into one report, rows tagged', () => {
    const merged = mergeStructures([
      {
        dataset: 'seeded',
        report: { base: 'a', sides: [{ slug: 'main' }], diff: [{ slug: 'main' }] },
      },
      { dataset: 'empty', report: { base: 'b', sides: [], diff: [{ slug: 'r3' }] } },
    ])
    expect(merged?.['base']).toBe('a')
    expect(merged?.['datasets']).toEqual(['seeded', 'empty'])
    expect(merged?.diff).toEqual([
      { slug: 'main', dataset: 'seeded' },
      { slug: 'r3', dataset: 'empty' },
    ])
    expect(mergeStructures([])).toBeUndefined()
  })
})

describe('the verdict', () => {
  const scores = {
    pages: [
      { slug: 'main', scheme: 'light', alignment: 'ok', heightDelta: 0, score: 0.985 },
      { slug: 'c1', scheme: 'light', alignment: 'ok', heightDelta: 0, score: 0.97 },
      { slug: 'r1', scheme: 'light', alignment: 'width-mismatch', heightDelta: 4, score: null },
    ],
  }
  const structure = {
    diff: [
      { slug: 'main', structural: 0 },
      { slug: 'c1', structural: 0 },
    ],
  }

  test('a failed pair is named in its line and never closed', () => {
    const [verdict] = verdictsOf(
      {
        pages: [
          { slug: 'r2', scheme: 'light', alignment: 'missing-side', heightDelta: 0, score: null },
        ],
      },
      undefined,
      {
        failures: parseFailures(['r2 (light): timed out'], 'live', 'seeded'),
        datasetOf: { r2: 'seeded' },
      }
    )
    expect(verdict?.closed).toBe(false)
    expect(verdict?.dataset).toBe('seeded')
    expect(gateLine(verdict as never)).toContain('FAILED in live: timed out')
  })

  test('closes only a pair passing all four gates', () => {
    const verdicts = verdictsOf(scores, structure)
    expect(verdicts.map((v) => v.closed)).toEqual([true, false, false])
    expect(gateLine(verdicts[0] as never)).toBe(
      'main (light) G1 ok · G2 Δh 0 · G3 0 · G4 98.50 % — closed'
    )
    expect(verdicts[2]?.g3).toBeNull()
  })

  test('the README names the counts, the unmeasured boards and a skipped setup', () => {
    const readme = renderRunReadme({
      date: '2026-10-16',
      clock: DEFAULT_PARITY_CLOCK,
      verdicts: verdictsOf(scores, structure),
      traffic: { live: 'requests 10 / 429s 0' },
      liveOnly: [{ slug: 's3', reason: 'offline' }],
      only: [],
      runs: [
        { dataset: 'seeded', slugs: ['main', 'c1', 'r1'], setups: ['establish-parity-state'] },
        { dataset: 'empty', slugs: ['r3'], setups: [] },
      ],
      failures: parseFailures(['r1 (light): timed out'], 'floor-a', 'seeded'),
    })
    expect(readme).toContain('**Verdict: 1/3 pairs closed.**')
    expect(readme).toContain('Failed to capture: 1.')
    expect(readme).toContain('- `r1` (light, seeded) — floor-a: timed out')
    expect(readme).toContain('`establish-parity-state`')
    expect(readme).toContain('UNSEEDED')
    expect(readme).toContain('- `s3` — offline')
  })
})

test('renderEnvFile writes one pair per seeded role', () => {
  expect(renderEnvFile({ admin: 'a@x', viewer: 'v@x', password: 'p' })).toBe(
    'SEED_ADMIN_EMAIL=a@x\nSEED_ADMIN_PASSWORD=p\nSEED_VIEWER_EMAIL=v@x\nSEED_VIEWER_PASSWORD=p\n'
  )
})
