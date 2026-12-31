/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  compactShotOf,
  fingerprintsOf,
  homeHostOf,
  layoutManifest,
  MANIFEST_SCHEMA,
  parseManifestHead,
} from './manifest-layout'
import { renderHostIndex, renderMainIndex } from './render-index'
import { buildManifest, NO_INJECTION, type BehaviourManifest, type ShotRecord } from './shot-record'

const shot = (id: string, extra: Partial<ShotRecord> = {}): ShotRecord => {
  const [host = '', dataset = 'empty', surface = 'console'] = id.split('/')
  return {
    id,
    host,
    hostKind: host === 'kitchen-sink' ? 'synthetic' : 'template',
    dataset: dataset as ShotRecord['dataset'],
    surface: surface as ShotRecord['surface'],
    scenario: 'every-console-route',
    state: 'default',
    route: '/_admin',
    status: 200,
    viewport: { name: 'desktop', width: 1440, height: 900, isMobile: false },
    scheme: 'light',
    darkApplied: false,
    role: 'admin',
    locale: 'en',
    mode: 'full',
    unlocked: false,
    files: [`captures/${id}.png`],
    cssWidth: 1440,
    cssHeight: 900,
    parts: 1,
    dpr: 2,
    clipped: false,
    requests: { total: 7, rateLimited: 1, rateLimitedPaths: ['/api/x'], serverErrors: 0 },
    pageErrors: [],
    consoleErrors: ['boom'],
    loadingMarkersLeft: {},
    sha256: ['first', 'second'],
    mutations: ['a very long mutation list the manifest no longer carries'],
    masks: [],
    durationMs: 10,
    injected: NO_INJECTION,
    ...extra,
  }
}

const twoHosts = (): BehaviourManifest =>
  buildManifest(
    {
      runId: 'r1',
      folder: 'docs/x/reviews/r1',
      engine: { sha: 'abc', dirty: false },
      version: '0.37.0',
      clock: '2026-09-24T10:00:00.000Z',
      seedDay: '2026-09-24',
      args: [],
      matrix: { viewports: ['desktop'], schemes: ['light'] },
      narrowed: false,
    },
    [
      { host: 'crm', hostKind: 'template', datasets: [], console: 'full' },
      { host: 'kitchen-sink', hostKind: 'synthetic', datasets: [], console: 'full' },
    ],
    [
      shot('kitchen-sink/empty/console/every-console-route/tables/default/desktop-light'),
      shot('kitchen-sink/empty/app/pages/home/default/desktop-light', { scenario: 'pages' }),
      shot('kitchen-sink/empty/console/fault-palette/searching/desktop-light', {
        fault: 'palette-searching',
        injected: { count: 1, byStatus: {}, paths: [] },
      }),
      shot('crm/empty/console/every-console-route/api-keys/default/desktop-light', {
        files: [],
        sha256: [],
        notApplicable: 'requires auth.apiKeys',
      }),
    ]
  )

describe('compactShotOf', () => {
  test('keeps the row fields and only the first part sha256', () => {
    const row = compactShotOf(
      shot('kitchen-sink/empty/console/every-console-route/tables/default/desktop-light')
    )
    expect(row).toMatchObject({
      viewport: 'desktop',
      requests: 7,
      rateLimited: 1,
      consoleErrors: 1,
      injected: 0,
      sha256: 'first',
    })
    expect(Object.keys(row)).not.toContain('mutations')
  })
})

describe('homeHostOf', () => {
  test('kitchen-sink when present, else the first host by name', () => {
    expect(homeHostOf(['crm', 'kitchen-sink', 'blog'])).toBe('kitchen-sink')
    expect(homeHostOf(['crm', 'blog'])).toBe('blog')
    expect(homeHostOf([])).toBeUndefined()
  })
})

describe('layoutManifest', () => {
  test('two hosts: manifest.json holds the home rows, manifest/<host>.json the other', () => {
    const files = layoutManifest(twoHosts())
    expect(files.map((f) => f.path)).toEqual(['manifest/crm.json', 'manifest.json'])
    const main = JSON.parse(files[1]?.text ?? '') as Record<string, unknown>
    expect(main.schema).toBe(MANIFEST_SCHEMA)
    expect(main.home).toBe('kitchen-sink')
    expect(main.parts).toEqual(['manifest/crm.json'])
    expect((main.shots as unknown[]).length).toBe(3)
    expect(Object.keys(main.totalsByHost as object)).toEqual(['crm', 'kitchen-sink'])
    const crm = JSON.parse(files[0]?.text ?? '') as { host: string; shots: { id: string }[] }
    expect(crm.host).toBe('crm')
    expect(crm.shots.map((s) => s.id)).toEqual([
      'crm/empty/console/every-console-route/api-keys/default/desktop-light',
    ])
  })

  test('home rows past the byte ceiling split by surface, faults on their own', () => {
    const files = layoutManifest(twoHosts(), 1500)
    expect(files.map((f) => f.path)).toEqual([
      'manifest/kitchen-sink-app.json',
      'manifest/kitchen-sink-console.json',
      'manifest/kitchen-sink-faults.json',
      'manifest/crm.json',
      'manifest.json',
    ])
    const main = JSON.parse(files.at(-1)?.text ?? '') as { shots: unknown[]; parts: string[] }
    expect(main.shots).toEqual([])
    expect(main.parts).toHaveLength(4)
  })
})

describe('reading a layout back', () => {
  test('parseManifestHead reads schema 1 and 2 heads; fingerprints merge across parts', () => {
    const files = layoutManifest(twoHosts())
    const main = files.find((f) => f.path === 'manifest.json')?.text ?? ''
    const head = parseManifestHead(main, 'manifest.json')
    expect(head.header.runId).toBe('r1')
    expect(head.parts).toEqual(['manifest/crm.json'])
    const shots = [
      ...fingerprintsOf(main, 'manifest.json'),
      ...fingerprintsOf(files[0]?.text ?? '', 'manifest/crm.json'),
    ]
    expect(shots).toHaveLength(4)
    expect(shots[0]?.sha256).toEqual(['first'])
    const v1 = JSON.stringify(twoHosts())
    expect(parseManifestHead(v1, 'v1').parts).toEqual([])
    const v1Rows = fingerprintsOf(v1, 'v1')
    expect(v1Rows.find((r) => r.id.startsWith('kitchen-sink/'))?.sha256).toEqual(['first'])
    expect(v1Rows.find((r) => r.id.startsWith('crm/'))?.sha256).toEqual([])
    expect(() => parseManifestHead('{}', 'bad.json')).toThrow('bad.json')
  })
})

describe('split index', () => {
  test('main index lists every host summary; a host index links PNGs one folder up', () => {
    const m = twoHosts()
    const main = renderMainIndex(m, { home: 'kitchen-sink', hostIndexes: ['index/crm.md'] })
    expect(main).toContain('requires auth.apiKeys')
    expect(main).toContain('`index/crm.md`')
    expect(main).toContain(
      '](captures/kitchen-sink/empty/console/every-console-route/tables/default/desktop-light.png)'
    )
    const crm = renderHostIndex(
      buildManifest(m.header, m.hosts, [
        ...m.shots,
        shot('crm/empty/console/every-console-route/tables/default/desktop-light'),
      ]),
      'crm'
    )
    expect(crm).toContain('](../captures/crm/empty/console/')
    expect(crm).not.toContain('kitchen-sink/empty')
  })
})
