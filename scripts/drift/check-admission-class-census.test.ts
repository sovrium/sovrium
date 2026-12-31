/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ADMISSION_CLASS_TABLE,
  admissionRowOf,
  type AdmissionClassRow,
} from '@/infrastructure/server/admission-classes'
import {
  CATCH_ALL_REQUESTS,
  evaluateAdmissionCensus,
  parseProbeOutput,
  parseScreenedOutput,
  PROBE_SENTINEL,
  sampleOf,
  SCREENED_ROWS,
  SCREENED_SENTINEL,
  scanApiRouteLiterals,
  type CensusInput,
} from './check-admission-class-census'

const TABLES: AdmissionClassRow = { path: '/api/tables*', place: 'own-action', why: 't' }
const HEALTH: AdmissionClassRow = { path: '/api/health', place: 'exempt', why: 'h' }
const SEARCH: AdmissionClassRow = { path: '/sovrium-search/*', place: 'exempt', why: 's' }

/** A two-row table matched the way the real one is: first match, `*` any rest. */
const rowOfTiny = (_method: string, path: string): AdmissionClassRow | undefined => {
  if (path === '/api/health') return HEALTH
  if (path.startsWith('/api/tables')) return TABLES
  if (path.startsWith('/sovrium-search/')) return SEARCH
  return undefined
}

const clean: CensusInput = {
  routes: [
    { method: 'GET', path: '/api/health' },
    { method: 'GET', path: '/api/tables/:tableId/records' },
  ],
  rows: [HEALTH, TABLES, SEARCH],
  rowOf: rowOfTiny,
  catchAll: [
    {
      method: 'GET',
      path: '/sovrium-search/index.json',
      row: '/sovrium-search/*',
      servedBy: 'static.ts',
      why: 'w',
    },
  ],
  literals: [{ route: 'GET /api/health', file: 'src/x.ts' }],
  readSource: (file) => (file === 'static.ts' ? "mount('sovrium-search')" : undefined),
}

const findings = (patch: Partial<CensusInput>): readonly string[] =>
  evaluateAdmissionCensus({ ...clean, ...patch })

describe('evaluateAdmissionCensus', () => {
  test('a whole table has no finding', () => {
    expect(findings({})).toEqual([])
  })

  test('an API route no row matches is unclassed', () => {
    expect(findings({ routes: [...clean.routes, { method: 'POST', path: '/api/new' }] })).toEqual([
      'UNCLASSED POST /api/new',
    ])
  })

  test('an ALL route is judged as GET and POST, once', () => {
    expect(findings({ routes: [...clean.routes, { method: 'ALL', path: '/api/new/*' }] })).toEqual([
      'UNCLASSED ALL /api/new/*',
    ])
  })

  test('the whole-API wildcard and off-API routes are never unclassed', () => {
    expect(
      findings({
        routes: [...clean.routes, { method: 'ALL', path: '/api/*' }, { method: 'GET', path: '/x' }],
      })
    ).toEqual([])
  })

  test('a row first-matching no route is dead', () => {
    const dead: AdmissionClassRow = { path: '/api/v1*', place: 'own-action', why: 'd' }
    expect(findings({ rows: [...clean.rows, dead] })).toEqual(['DEAD ROW /api/v1*'])
  })

  test('a row shadowed by an earlier one is dead', () => {
    const shadowed: AdmissionClassRow = {
      path: '/api/tables/:t/records',
      place: 'export',
      why: 's',
    }
    expect(findings({ rows: [...clean.rows, shadowed] })).toEqual([
      'DEAD ROW /api/tables/:t/records',
    ])
  })

  test('a method-scoped dead row names its methods', () => {
    const dead: AdmissionClassRow = { path: '/x', methods: ['GET'], place: 'page-load', why: 'd' }
    expect(findings({ rows: [...clean.rows, dead] })).toEqual(['DEAD ROW /x [GET]'])
  })

  test('a prefix row taking a neighbour’s path bleeds; `/` and `.` continuations do not', () => {
    const routes = [
      ...clean.routes,
      { method: 'GET', path: '/api/tables' },
      { method: 'GET', path: '/api/tables.json' },
      { method: 'GET', path: '/api/tablespace/:id' },
    ]
    expect(findings({ routes })).toEqual(['BLEED /api/tables* takes /api/tablespace/:id'])
  })

  test('a catch-all request the named row no longer classes fails', () => {
    expect(
      findings({ rowOf: (m, p) => (p.startsWith('/sovrium') ? undefined : rowOfTiny(m, p)) })
    ).toEqual([
      'CATCH-ALL REQUEST GET /sovrium-search/index.json is not classed by /sovrium-search/*',
      'DEAD ROW /sovrium-search/*',
    ])
  })

  test('a catch-all request whose serving file stopped naming it fails', () => {
    expect(findings({ readSource: () => undefined })).toEqual([
      'CATCH-ALL REQUEST /sovrium-search/index.json: static.ts no longer serves it',
    ])
  })

  test('a source literal no probe mounts fails', () => {
    expect(
      findings({ literals: [...clean.literals, { route: 'POST /api/ghost', file: 'src/y.ts' }] })
    ).toEqual(['UNMOUNTED LITERAL POST /api/ghost (src/y.ts)'])
  })

  test('a route a screen ranks is never unclassed', () => {
    const routes = [...clean.routes, { method: 'ALL', path: '/api/mcp-moved' }]
    expect(findings({ routes })).toEqual(['UNCLASSED ALL /api/mcp-moved'])
    expect(
      findings({ routes, screened: new Set(['GET /api/mcp-moved', 'POST /api/mcp-moved']) })
    ).toEqual([])
  })

  test('the rows every route of which is screened are exactly the declared ones', () => {
    const screened = new Set(['GET /api/tables/:tableId/records'])
    expect(findings({ screened, screenedRows: ['/api/tables*'] })).toEqual([])
    expect(findings({ screenedRows: ['/api/tables*'] })).toEqual(['SCREEN LOST /api/tables*'])
    expect(findings({ screened })).toEqual(['SCREENED UNDECLARED /api/tables*'])
  })
})

describe('sampleOf', () => {
  test('parameters, constrained and optional, and wildcards become one segment each', () => {
    expect(sampleOf('/api/tables/:tableId/records/:recordId{[0-9]+}')).toBe(
      '/api/tables/census-param/records/census-param'
    )
    expect(sampleOf('/api/x/:id?')).toBe('/api/x/census-param')
    expect(sampleOf('/assets/*')).toBe('/assets/census-rest')
    expect(sampleOf('*')).toBe('/census-rest')
    expect(sampleOf('/api/*')).toBe('/api/census-rest')
  })
})

describe('scanApiRouteLiterals', () => {
  test('reads route literals and skips comment lines and templates', () => {
    const source = [
      "  .get('/api/health', h)",
      '  .post("/api/tables/:tableId/records", h).all(\'/api/x\', h)',
      " * app.get('/api/items', handler)",
      "  // .delete('/api/gone', h)",
      '  .get(`/api/${slug}`, h)',
      "  .get('/sitemap.xml', h)",
    ].join('\n')
    expect(scanApiRouteLiterals(source)).toEqual([
      'GET /api/health',
      'POST /api/tables/:tableId/records',
      'ALL /api/x',
    ])
  })
})

describe('parseProbeOutput', () => {
  test('reads the sentinel line into routes', () => {
    expect(parseProbeOutput(`noise\n${PROBE_SENTINEL}["GET /api/health","ALL *"]\n`)).toEqual([
      { method: 'GET', path: '/api/health' },
      { method: 'ALL', path: '*' },
    ])
  })

  test('throws without a payload line or on a wrong payload', () => {
    expect(() => parseProbeOutput('nothing')).toThrow('printed no payload line')
    expect(() => parseProbeOutput(`${PROBE_SENTINEL}{"a":1}`)).toThrow('not a list of routes')
  })
})

describe('parseScreenedOutput', () => {
  test('reads the screened line, and throws without one', () => {
    expect(parseScreenedOutput(`${SCREENED_SENTINEL}["POST /mcp"]\n`)).toEqual(['POST /mcp'])
    expect(() => parseScreenedOutput(`${PROBE_SENTINEL}[]`)).toThrow('printed no screened line')
  })
})

describe('the real table', () => {
  test('every SCREENED row is a row of the table', () => {
    const keys = ADMISSION_CLASS_TABLE.map((row) =>
      row.methods === undefined ? row.path : `${row.path} [${row.methods.join(',')}]`
    )
    for (const key of Object.keys(SCREENED_ROWS)) expect(keys).toContain(key)
  })

  test('every catch-all request is classed by the row it names today', () => {
    for (const request of CATCH_ALL_REQUESTS) {
      expect(admissionRowOf(request.method, request.path)?.path).toBe(request.row)
    }
  })

  test('the census rows are the table the server reads', () => {
    expect(ADMISSION_CLASS_TABLE.some((row) => row.path === '/api/tables*')).toBe(true)
  })
})
