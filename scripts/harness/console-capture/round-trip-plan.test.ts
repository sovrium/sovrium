/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { TEMPLATES_ROOT } from '../../lib/template-root'
import {
  barOf,
  closes,
  compareCommand,
  configPasses,
  configSlugOf,
  DEFAULT_CONFIGS,
  MIGRATE_FIXTURE,
  pageVerdictsOf,
  pairMapOf,
  parseRoundTripArgs,
  plannedPagesOf,
  recordDirOf,
  renderRoundTripReadme,
  toolImportPasses,
  type ConfigRun,
  type ToolImport,
} from './round-trip-plan'
import { parsePairMap } from './template-mode'

const ROOT = '/repo'

const diff = (slug: string, structural: number) =>
  ({ slug, structural }) as unknown as Parameters<typeof pageVerdictsOf>[0]['g3'][number]

const edited = (floors: Readonly<Record<string, number>>) => ({
  kind: 'edited' as const,
  floors,
})

const row = (over: Partial<ToolImport>): ToolImport => ({
  tool: 'figma',
  file: 'f',
  dryRunChanges: [],
  writtenBytes: 0,
  changedFiles: [],
  pages: [],
  ...over,
})

describe('parseRoundTripArgs', () => {
  test('defaults: round-trip over a template and the console, light, today', () => {
    const args = parseRoundTripArgs([], '2026-10-20')
    expect(args).toMatchObject({
      mode: 'round-trip',
      configs: [...DEFAULT_CONFIGS],
      date: '2026-10-20',
      record: false,
      scheme: 'light',
      viewport: [1280, 900],
    })
    expect(args.source).toBeUndefined()
  })

  test('migrate defaults to the fixture pair', () => {
    expect(parseRoundTripArgs(['--mode', 'migrate'], '2026-10-20')).toMatchObject({
      configs: [`${MIGRATE_FIXTURE}/app.yaml`],
      source: `${MIGRATE_FIXTURE}/source`,
      sourceSelectors: `${MIGRATE_FIXTURE}/source-selectors.json`,
    })
  })

  test('repeatable --config, --record, --viewport and --edited', () => {
    const args = parseRoundTripArgs(
      [
        '--config',
        'a/app.yaml',
        '--config=b/app.yaml',
        '--record',
        '--viewport',
        '390x844',
        '--edited',
        'e',
      ],
      '2026-10-20'
    )
    expect(args).toMatchObject({
      configs: ['a/app.yaml', 'b/app.yaml'],
      record: true,
      viewport: [390, 844],
      edited: 'e',
    })
  })

  test('refuses unknown flags, stray arguments and crossed modes', () => {
    expect(() => parseRoundTripArgs(['--nope'])).toThrow('unknown argument')
    expect(() => parseRoundTripArgs(['stray'])).toThrow('unknown argument')
    expect(() => parseRoundTripArgs(['--mode', 'x'])).toThrow('--mode')
    expect(() => parseRoundTripArgs(['--clock', '2026-10-15T10:00:00'])).toThrow('--clock')
    expect(() => parseRoundTripArgs(['--mode', 'migrate', '--edited', 'e'])).toThrow('--edited')
    expect(() => parseRoundTripArgs(['--source', 's'])).toThrow('migrate flags')
    expect(() => parseRoundTripArgs(['--config'])).toThrow('--config needs a value')
  })
})

describe('where a run goes', () => {
  test('a template records beside its stories, the console beside its own', () => {
    expect(configSlugOf(ROOT, `${TEMPLATES_ROOT}/crm/app.yaml`)).toBe('crm')
    expect(configSlugOf(ROOT, 'src/admin/app.ts')).toBe('console')
    expect(recordDirOf(ROOT, `${TEMPLATES_ROOT}/crm/app.yaml`, 'round-trip', '2026-10-20')).toBe(
      'docs/user-stories/template-apps/crm/parity/round-trip-2026-10-20'
    )
    expect(recordDirOf(ROOT, 'src/admin/app.ts', 'round-trip', '2026-10-20')).toBe(
      'docs/user-stories/as-business-admin/admin/console/parity/round-trip-2026-10-20'
    )
    expect(
      recordDirOf(ROOT, `${MIGRATE_FIXTURE}/app.yaml`, 'migrate', '2026-10-20')
    ).toBeUndefined()
  })
})

describe('plannedPagesOf + pairMapOf', () => {
  const pages = [
    { name: 'home', path: '/', signIn: false },
    { name: 'record', path: '/records/:id', signIn: true },
    { name: 'moved', path: '/moved', signIn: false },
    { name: 'not-found', path: '/404', signIn: false },
    { name: 'admin', path: '/admin', signIn: true },
  ]
  const statuses: Readonly<Record<string, number>> = {
    '/': 200,
    '/moved': 301,
    '/404': 404,
    '/admin': 200,
  }

  test('static pages that answer render; a dynamic path and a redirect are skipped with a reason', () => {
    const { planned, skipped } = plannedPagesOf(pages, (p) => statuses[p])
    expect(planned.map((p) => `${p.name}:${String(p.status)}:${p.signIn}`)).toEqual([
      'home:200:none',
      'not-found:404:none',
      'admin:200:admin',
    ])
    expect(skipped.map((s) => s.name)).toEqual(['record', 'moved'])
  })

  test('the map parses as a template pair map, holds a non-2xx status and crops the body', () => {
    const { planned } = plannedPagesOf(pages, (p) => statuses[p])
    const map = parsePairMap(pairMapOf(planned, { viewport: [1280, 900], scheme: 'light' }))
    const notFound = map.pairs.find((p) => p.slug === 'not-found')
    expect(notFound).toMatchObject({ route: '/404', expectStatus: 404, signIn: 'none' })
    expect(map.pairs.find((p) => p.slug === 'home')?.expectStatus).toBeUndefined()
    expect(map.pairs.find((p) => p.slug === 'admin')?.signIn).toBe('admin')
    expect(notFound?.crop?.live).toBe('body')
  })
})

describe('compareCommand', () => {
  test('the null round trip passes no comparer bar, an edited import its floor file', () => {
    const base = { step: 's', current: 'c', target: 't', diff: 'd', scores: 'x.json' }
    expect(compareCommand({ ...base, bar: 'identical' }).argv).not.toContain('--floor-from')
    expect(compareCommand({ ...base, bar: 'identical' }).argv).toContain('--require-align')
    const floored = compareCommand({ ...base, bar: { floor: 'floor.json' } }).argv
    expect(floored).toContain('--floor-from')
    expect(floored).toContain('--require-equal-height')
  })
})

describe('verdicts', () => {
  const scores = [
    { slug: 'home', scheme: 'light', alignment: 'ok', heightDelta: 0, score: 1 },
    { slug: 'about', scheme: 'light', alignment: 'ok', heightDelta: 0, score: 0.9999 },
  ]

  const NULL = { kind: 'null' as const, floors: { 'home::light': 1, 'about::light': 1 } }

  test('the null bar is pixel identity on a page that reproduces itself; 99.99 % fails G4', () => {
    const verdicts = pageVerdictsOf({
      scores,
      g3: [diff('home', 0), diff('about', 0)],
      g5: { home: [], about: [] },
      bar: NULL,
    })
    expect(verdicts.map(closes)).toEqual([true, false])
  })

  test('a page that does not reproduce itself is held to its own floor', () => {
    expect(barOf({ kind: 'null', floors: {} }, 'home', 'light')).toBe(1)
    expect(barOf({ kind: 'null', floors: { 'home::light': 0.9999 } }, 'home', 'light')).toBeCloseTo(
      0.9994,
      6
    )
  })

  test('an edited import is held to its own floor, capped at the closing bar', () => {
    expect(barOf(edited({ 'home::light': 0.995 }), 'home', 'light')).toBeCloseTo(0.98, 6)
    expect(barOf(edited({ 'home::light': 0.97 }), 'home', 'light')).toBeCloseTo(0.9695, 6)
    expect(barOf(edited({}), 'home', 'light')).toBeCloseTo(0.98, 6)
  })

  test('a G3 or G5 finding stops a page closing, an unmeasured one does not', () => {
    const [home] = pageVerdictsOf({
      scores: [scores[0] as (typeof scores)[number]],
      g3: [diff('home', 2)],
      g5: {},
      bar: NULL,
    })
    expect(home?.g3).toBe(false)
    expect(home?.g5).toBeNull()
    expect(home === undefined ? true : closes(home)).toBe(false)
  })

  test('a null import fails on a change, a written byte, a moved file or an error', () => {
    expect(toolImportPasses(row({}))).toBe(true)
    expect(toolImportPasses(row({ writtenBytes: null }))).toBe(true)
    expect(toolImportPasses(row({ dryRunChanges: ['home.removed (1)'] }))).toBe(false)
    expect(toolImportPasses(row({ writtenBytes: 5606 }))).toBe(false)
    expect(toolImportPasses(row({ changedFiles: ['~ app.yaml'] }))).toBe(false)
    expect(toolImportPasses(row({ error: 'x' }))).toBe(false)
  })

  test('the README names every tool, page and finding', () => {
    const run: ConfigRun = {
      config: `${TEMPLATES_ROOT}/hello-world/app.yaml`,
      slug: 'hello-world',
      dataset: 'empty',
      skipped: [{ name: 'moved', path: '/moved', reason: 'answers 301' }],
      g5: { home: [{ kind: 'missing', id: 'home:/components/0', detail: 'not stamped' }] },
      imports: [
        row({
          tool: 'claude-design',
          writtenBytes: 5606,
          pages: pageVerdictsOf({ scores, g3: [], g5: {}, bar: NULL }),
        }),
      ],
      floors: { 'home::light': 1 },
      traffic: { A: 'requests 10 / 429s 0' },
      edited: [],
    }
    expect(configPasses(run)).toBe(false)
    const readme = renderRoundTripReadme({
      date: '2026-10-20',
      clock: 'c',
      run,
      viewport: [1280, 900],
    })
    expect(readme).toContain('null round trip BROKEN')
    expect(readme).toContain('| claude-design | home | light |')
    expect(readme).toContain('missing `home:/components/0`')
    expect(readme).toContain('`moved` (`/moved`): answers 301')
  })
})
