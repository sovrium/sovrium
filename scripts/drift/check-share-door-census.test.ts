/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateShareDoorCensus,
  parseProbeOutput,
  PROBE_SENTINEL,
  scanTableRouteLiterals,
  toTableRoutes,
  type ShareDoorCensusInput,
} from './check-share-door-census'

const READ = 'GET /api/tables/:tableId/records/:recordId'
const LIST = 'GET /api/tables/:tableId/records'

const clean: ShareDoorCensusInput = {
  mounted: [LIST, READ],
  doors: [
    { route: READ, opens: 'view', coverage: 'matrix', send: { path: '/x/{id}' }, openStatus: 200 },
    { route: LIST, opens: 'never', coverage: 'deferred', reason: 'a reason' },
  ],
  outside: [{ door: 'page rendering', held: 'the caller’s own rights' }],
  literals: [{ route: READ, file: 'src/presentation/api/x.ts' }],
  baseline: [],
}

const findings = (patch: Partial<ShareDoorCensusInput>): readonly string[] =>
  evaluateShareDoorCensus({ ...clean, ...patch })

describe('evaluateShareDoorCensus', () => {
  test('a complete registry has no finding', () => {
    expect(findings({})).toEqual([])
  })

  test('a declared route with no row fails', () => {
    const route = 'POST /api/tables/:tableId/records/:recordId/archive'
    expect(findings({ mounted: [...clean.mounted, route] })).toEqual([
      `NO ROW: ${route} is declared and has no row in specs/tables/permissions/share-doors.ts`,
    ])
  })

  test('a route with two rows fails', () => {
    const extra = {
      route: LIST,
      opens: 'never' as const,
      coverage: 'deferred' as const,
      reason: 'r',
    }
    expect(findings({ doors: [...clean.doors, extra] })[0]).toStartWith(`DUPLICATE ROW: ${LIST}`)
  })

  test('a row whose route is no longer declared is stale', () => {
    expect(findings({ mounted: [READ], literals: [] })).toEqual([
      `STALE ROW: ${LIST} is no longer declared by the Hono app`,
    ])
  })

  test('a deferred row needs a reason, a matrix row a send, an opening matrix row a status', () => {
    const doors = [
      { route: READ, opens: 'view' as const, coverage: 'matrix' as const },
      { route: LIST, opens: 'never' as const, coverage: 'deferred' as const, reason: ' ' },
    ]
    expect(findings({ doors })).toEqual([
      `MATRIX ROW WITHOUT send: ${READ}`,
      `OPENING ROW WITHOUT openStatus: ${READ} opens at view`,
      `DEFERRED WITHOUT REASON: ${LIST}`,
    ])
  })

  test('a never or own matrix row needs no openStatus', () => {
    const doors = [
      { route: READ, opens: 'own' as const, coverage: 'matrix' as const, send: { path: '/x' } },
      clean.doors[1]!,
    ]
    expect(findings({ doors })).toEqual([])
  })

  test('the outside list must not be empty, and each entry says how it is held', () => {
    expect(findings({ outside: [] })).toEqual(['OUTSIDE_SHARE_DOORS is empty'])
    expect(findings({ outside: [{ door: 'search', held: '' }] })).toEqual([
      'OUTSIDE DOOR WITHOUT held: search',
    ])
  })

  test('a source literal the probe did not mount fails', () => {
    const route = 'GET /api/tables/:tableId/hidden'
    expect(findings({ literals: [{ route, file: 'src/presentation/api/y.ts' }] })[0]).toStartWith(
      `UNMOUNTED LITERAL: ${route}`
    )
  })

  test('a baselined route passes while it has no row, and fails once it is drained', () => {
    const route = 'DELETE /api/tables/:tableId/calendar-feed/token'
    const baseline = [{ route, reason: 'waiting' }]
    expect(findings({ mounted: [...clean.mounted, route], baseline })).toEqual([])
    expect(findings({ baseline })[0]).toStartWith(`BASELINE ENTRY DRAINED: ${route} is no longer`)
    const doors = [
      ...clean.doors,
      { route, opens: 'never' as const, coverage: 'deferred' as const, reason: 'r' },
    ]
    expect(findings({ mounted: [...clean.mounted, route], doors, baseline })[0]).toStartWith(
      `BASELINE ENTRY DRAINED: ${route} now has a row`
    )
  })
})

describe('the route readers', () => {
  test('toTableRoutes keeps table routes and :recordId routes, drops ALL, dedupes, sorts', () => {
    expect(
      toTableRoutes([
        { method: 'GET', path: '/api/tables/:tableId/records' },
        { method: 'GET', path: '/api/tables/:tableId/records' },
        { method: 'ALL', path: '/api/tables/:tableId/*' },
        { method: 'GET', path: '/api/admin/tables/:table/records/:recordId/access' },
        { method: 'GET', path: '/api/health' },
      ])
    ).toEqual([
      'GET /api/admin/tables/:table/records/:recordId/access',
      'GET /api/tables/:tableId/records',
    ])
  })

  test('scanTableRouteLiterals reads every verb, and no template interpolation', () => {
    const source = [
      `app.get('/api/tables/:tableId/records', h)`,
      `app.post("/api/tables/:tableId/records/:recordId/comments", h)`,
      'app.delete(`/api/tables/:tableId/records/${id}`, h)',
      `app.get('/api/forms/:formId', h)`,
    ].join('\n')
    expect(scanTableRouteLiterals(source)).toEqual([
      'GET /api/tables/:tableId/records',
      'POST /api/tables/:tableId/records/:recordId/comments',
    ])
  })

  test('parseProbeOutput reads the sentinel line and refuses anything else', () => {
    expect(parseProbeOutput(`noise\n${PROBE_SENTINEL}["GET /a"]\n`)).toEqual(['GET /a'])
    expect(() => parseProbeOutput('no payload')).toThrow()
    expect(() => parseProbeOutput(`${PROBE_SENTINEL}{"a":1}`)).toThrow()
  })
})
