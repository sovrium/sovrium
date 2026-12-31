/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildManifest,
  latestById,
  NO_INJECTION,
  parseManifest,
  parseShotRecord,
  serializeManifest,
  sortShots,
  totalsByHost,
  totalsOf,
  type ManifestHeader,
  type ShotRecord,
} from './shot-record'

const record = (over: Partial<ShotRecord>): ShotRecord => ({
  id: 'crm/empty/app/pages/home/default/desktop-light',
  host: 'crm',
  hostKind: 'template',
  dataset: 'empty',
  surface: 'app',
  scenario: 'pages',
  item: 'home',
  state: 'default',
  route: '/',
  status: 200,
  viewport: { name: 'desktop', width: 1440, height: 900, isMobile: false },
  scheme: 'light',
  darkApplied: false,
  role: 'anonymous',
  locale: 'en',
  mode: 'full',
  unlocked: false,
  files: ['captures/app/empty/pages/home/default/desktop-light.png'],
  cssWidth: 1440,
  cssHeight: 2000,
  parts: 0,
  dpr: 2,
  clipped: false,
  requests: { total: 12, rateLimited: 0, rateLimitedPaths: [], serverErrors: 0 },
  pageErrors: [],
  consoleErrors: [],
  loadingMarkersLeft: {},
  sha256: ['abc'],
  mutations: [],
  masks: [],
  durationMs: 100,
  injected: NO_INJECTION,
  ...over,
})

const header: ManifestHeader = {
  runId: '2026-10-13',
  folder: 'docs/user-stories/template-apps/crm/reviews/2026-10-13',
  engine: { sha: 'deadbeef', dirty: false },
  version: '0.37.0',
  clock: '2026-09-24T10:00:00.000Z',
  seedDay: '2026-09-24',
  args: ['--hosts', 'crm'],
  matrix: { viewports: ['desktop'], schemes: ['light', 'dark'] },
  narrowed: false,
}

describe('totals', () => {
  test('count each measure, and dark-not-applied only on dark shots', () => {
    const shots = [
      record({}),
      record({
        id: 'b',
        scheme: 'dark',
        darkApplied: false,
        clipped: true,
        invalid: '429',
        requests: { total: 3, rateLimited: 2, rateLimitedPaths: ['/api/x'], serverErrors: 1 },
        pageErrors: ['boom'],
      }),
      record({ id: 'c', host: 'blog', files: [], degraded: 'no SMTP', sha256: [] }),
    ]
    expect(totalsOf(shots)).toEqual({
      shots: 3,
      captured: 2,
      invalid: 1,
      degraded: 1,
      skipped: 0,
      notApplicable: 0,
      noLoadingMarker: 0,
      rateLimited: 2,
      serverErrors: 1,
      pageErrors: 1,
      consoleErrors: 0,
      clipped: 1,
      injected: 0,
      darkNotApplied: 1,
    })
    expect([...totalsByHost(shots).keys()]).toEqual(['blog', 'crm'])
  })
})

describe('manifest', () => {
  test('sorts shots by id, stably', () => {
    const sorted = sortShots([record({ id: 'b' }), record({ id: 'a' }), record({ id: 'c' })])
    expect(sorted.map((s) => s.id)).toEqual(['a', 'b', 'c'])
  })

  test('round-trips through its canonical JSON', () => {
    const manifest = buildManifest(
      header,
      [
        {
          host: 'crm',
          hostKind: 'template',
          datasets: [{ dataset: 'empty', applicable: true }],
          console: 'host',
        },
      ],
      [record({ id: 'b' }), record({ id: 'a', fault: 'source-500', faultKind: 'error' })]
    )
    const text = serializeManifest(manifest)
    expect(parseManifest(text, 'm.json')).toEqual(manifest)
    expect(serializeManifest(parseManifest(text, 'm.json'))).toBe(text)
    expect(text.endsWith('\n')).toBe(true)
  })

  test('canonical JSON sorts keys and drops undefined', () => {
    const text = serializeManifest(record({ item: undefined }))
    expect(text).not.toContain('"item"')
    const keys = Object.keys(JSON.parse(text) as object)
    expect(keys).toEqual(keys.toSorted())
  })

  test('a file that is not a manifest or a record is named in the error', () => {
    expect(() => parseManifest('{"header":{}}', 'bad.json')).toThrow(
      'bad.json is not a behaviour manifest'
    )
    expect(() => parseShotRecord('{"id":1}', 'shot.json')).toThrow(
      'shot.json is not a behaviour shot record'
    )
  })
})

describe('latestById', () => {
  test('a shot recorded at the old shared path and the new one counts once, the newest kept', () => {
    const old = record({ id: 'k/empty/console/account/default/desktop-light', clipped: true })
    const fresh = record({ id: 'k/empty/console/account/default/desktop-light', clipped: false })
    const other = record({ id: 'k/empty/console/other/default/desktop-light' })
    const kept = latestById([
      { record: fresh, mtimeMs: 2 },
      { record: old, mtimeMs: 1 },
      { record: other, mtimeMs: 1 },
    ])
    expect(kept).toHaveLength(2)
    expect(kept.find((r) => r.id === old.id)?.clipped).toBe(false)
  })
})
