/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  addTraffic,
  createInjectionLedger,
  faultShotProblem,
  formatInvalidLine,
  formatTrafficLine,
  healthManifestFields,
  invalidReasonOf,
  LOADING_MARKERS,
  LOADING_TIMEOUT_MS,
  pairInvalidReason,
  statusProblem,
  tallyInjected,
  tallyResponses,
  type CaptureHealth,
  type RunTraffic,
} from './capture-health'
import { isFolderComplete } from './capture-manifest'

/** Every scratch directory this file creates, removed once its tests finish. */
const scratchDirs: string[] = []
const trackScratch = (dir: string): string => {
  scratchDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true })
})

const clean: CaptureHealth = { requests: 12, rateLimited: 0, rateLimitedPaths: [], loading: {} }

describe('tallyResponses', () => {
  test('counts every response and the 429s, with each limited PATH once', () => {
    const health = tallyResponses([
      { status: 200, url: 'http://localhost:3000/' },
      { status: 429, url: 'http://localhost:3000/api/tables/assets/records?page=1' },
      { status: 429, url: 'http://localhost:3000/api/tables/assets/records?page=2' },
      { status: 304, url: 'http://localhost:3000/assets/app.css' },
      { status: 429, url: 'http://localhost:3000/api/tables/deals/records' },
    ])
    expect(health).toEqual({
      requests: 5,
      rateLimited: 3,
      rateLimitedPaths: ['/api/tables/assets/records', '/api/tables/deals/records'],
    })
  })

  test('an empty page is zero traffic, not an error', () => {
    expect(tallyResponses([])).toEqual({ requests: 0, rateLimited: 0, rateLimitedPaths: [] })
  })

  test('a 4xx that is not 429 is traffic, never a rate limit', () => {
    expect(tallyResponses([{ status: 404, url: '/favicon.ico' }]).rateLimited).toBe(0)
  })
})

describe('invalidReasonOf', () => {
  test('a clean capture is valid', () => {
    expect(invalidReasonOf(clean)).toBeUndefined()
  })

  test('ANY 429 invalidates, names the paths and the cure', () => {
    const reason = invalidReasonOf({
      ...clean,
      rateLimited: 1,
      rateLimitedPaths: ['/api/tables/assets/records'],
    })
    expect(reason).toBe(
      '1 of 12 request(s) answered 429 (/api/tables/assets/records) — boot the preview with ' +
        'RATE_LIMIT_WINDOW_SECONDS=1'
    )
  })

  test('more than three limited paths are elided, never dropped silently', () => {
    const reason = invalidReasonOf({
      ...clean,
      rateLimited: 4,
      rateLimitedPaths: ['/a', '/b', '/c', '/d'],
    })
    expect(reason).toContain('(/a, /b, /c, …)')
  })

  test('a loading marker still visible invalidates, per selector', () => {
    expect(invalidReasonOf({ ...clean, loading: { '[data-skeleton-row]': 5 } })).toBe(
      `still loading after ${String(LOADING_TIMEOUT_MS)}ms: [data-skeleton-row] x5`
    )
  })

  test('both causes are reported together', () => {
    const reason = invalidReasonOf({
      ...clean,
      rateLimited: 2,
      rateLimitedPaths: ['/api/tables/x/records'],
      loading: { '[aria-busy="true"]': 1 },
    })
    expect(reason?.split('; ')).toHaveLength(2)
  })
})

describe('formatInvalidLine', () => {
  test('is the exact line the capture prints', () => {
    expect(formatInvalidLine('assets-gallery (light)', 'X')).toBe(
      '⚠ assets-gallery (light) INVALID — X'
    )
  })
})

describe('healthManifestFields', () => {
  test('a valid capture records its traffic and NO invalid field', () => {
    expect(healthManifestFields(clean)).toEqual({
      requests: { requests: 12, rateLimited: 0, rateLimitedPaths: [] },
    })
  })

  test('an invalid capture records why, and what was still loading', () => {
    const fields = healthManifestFields({ ...clean, loading: { '[data-skeleton-row]': 5 } })
    expect(fields.loading).toEqual({ '[data-skeleton-row]': 5 })
    expect(fields.invalid).toContain('still loading')
  })
})

describe('pairInvalidReason — the marker compare-captures reads', () => {
  test('two valid sides, or manifests from before the field, are a pair', () => {
    expect(pairInvalidReason({}, {})).toBeUndefined()
    expect(pairInvalidReason(undefined, undefined)).toBeUndefined()
  })

  test('either side invalid makes the pair invalid, named by side', () => {
    expect(pairInvalidReason({ invalid: 'a 429' }, {})).toBe('current: a 429')
    expect(pairInvalidReason({}, { invalid: 'loading' })).toBe('target: loading')
    expect(pairInvalidReason({ invalid: 'a' }, { invalid: 'b' })).toBe('current: a | target: b')
  })
})

describe('isFolderComplete — an invalid capture is re-shot', () => {
  test('a manifest marked invalid reads incomplete even with its PNG present', () => {
    const dir = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-capture-health-')))
    writeFileSync(join(dir, 'light.png'), 'png')
    const entry = { scheme: 'light', files: ['light.png'] }
    writeFileSync(join(dir, 'capture.json'), JSON.stringify({ light: entry }))
    expect(isFolderComplete(dir, 'light')).toBe(true)
    writeFileSync(
      join(dir, 'capture.json'),
      JSON.stringify({ light: { ...entry, invalid: 'a 429' } })
    )
    expect(isFolderComplete(dir, 'light')).toBe(false)
  })
})

describe('run traffic', () => {
  test('sums per-capture traffic, tolerating manifests without it', () => {
    const total = [
      { requests: 30, rateLimited: 0 },
      undefined,
      { requests: 12, rateLimited: 3 },
    ].reduce<RunTraffic>(
      (sum, capture) => addTraffic(sum, capture),
      addTraffic(undefined, undefined)
    )
    expect(total).toEqual({ requests: 42, rateLimited: 3 })
    expect(formatTrafficLine(total)).toBe('requests 42 / 429s 3')
  })
})

describe('statusProblem — the status a live route must answer', () => {
  test('default contract: any 2xx passes, anything else is named', () => {
    expect(statusProblem(200, undefined)).toBeUndefined()
    expect(statusProblem(204, undefined)).toBeUndefined()
    expect(statusProblem(404, undefined)).toBe('answered 404')
    expect(statusProblem(500, undefined)).toBe('answered 500')
  })

  test('an expected 404 passes on 404 and ONLY on 404', () => {
    expect(statusProblem(404, 404)).toBeUndefined()
    expect(statusProblem(200, 404)).toBe('answered 200, the pair expects 404')
    expect(statusProblem(500, 404)).toBe('answered 500, the pair expects 404')
  })
})

describe('LOADING_MARKERS — held against the source that writes them', () => {
  // A renamed marker would turn the guard blind without a sound: the wait would
  // clear at once and a skeleton would be scored again. So every row names the
  // files that write it, and each must still contain its probe.
  const root = join(import.meta.dir, '..', '..', '..')
  for (const marker of LOADING_MARKERS)
    for (const file of marker.writtenBy)
      test(`${file} still writes ${marker.probe}`, () => {
        expect(readFileSync(join(root, file), 'utf8')).toContain(marker.probe)
      })

  test('the designed skeleton COMPONENT is not a loading marker', () => {
    expect(LOADING_MARKERS.some((m) => m.selector.includes('data-skeleton]'))).toBe(false)
    expect(LOADING_MARKERS.some((m) => m.selector === '[data-skeleton]')).toBe(false)
  })
})

describe('origin classification', () => {
  test('the ledger knows only what it marked', () => {
    const ledger = createInjectionLedger()
    const ours = {}
    ledger.mark(ours)
    expect(ledger.has(ours)).toBe(true)
    expect(ledger.has({})).toBe(false)
    expect(ledger.has(undefined)).toBe(false)
  })

  test('injected responses are tallied apart, by status and path', () => {
    expect(
      tallyInjected([
        { status: 500, url: 'http://h/api/admin/overview', injected: true },
        { status: 500, url: 'http://h/api/admin/overview?retry=1', injected: true },
        { status: 500, url: 'http://h/api/admin/real', injected: false },
      ])
    ).toEqual({ count: 2, byStatus: { '500': 2 }, paths: ['/api/admin/overview'] })
  })

  test('a fault that never fired, or a released loading hold, is a problem; a held one without a marker is not', () => {
    const base = {
      faultKind: 'error' as const,
      interceptInstalled: true,
      injectedCount: 0,
      markerSeen: undefined,
      held: false,
    }
    expect(faultShotProblem(base)).toContain('never triggered')
    expect(faultShotProblem({ ...base, injectedCount: 3 })).toBeUndefined()
    expect(faultShotProblem({ ...base, injectedCount: 1, faultKind: 'loading' })).toContain(
      'released before the shot'
    )
    expect(
      faultShotProblem({ ...base, injectedCount: 1, faultKind: 'loading', held: true })
    ).toBeUndefined()
    expect(
      faultShotProblem({ ...base, interceptInstalled: false, faultKind: 'network' })
    ).toBeUndefined()
  })
})
