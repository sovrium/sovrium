/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  instanceFactsResponseSchema,
  oauthApplicationTypeSchema,
  type InstanceFactsResponse,
  instanceFactsQuerySchema,
  releaseStatusLevelSchema,
} from './instance'

// `satisfies` (not `:`) so the literal types survive — `oauthApplicationType`
// must stay the two-member union rather than widening to `string`.
const FACTS = {
  origin: 'https://app.example.com',
  version: '1.4.0',
  apiKeysEnabled: true,
  oauthApplicationType: 'web',
  exampleTable: 'clients',
  tableCount: 4,
  tables: [{ name: 'clients' }, { name: 'plans' }, { name: 'projets' }, { name: 'demandes' }],
  mcpToolCount: 2,
  mcpToolCountTable: 2,
  mcpToolCountAutomation: 0,
  mcpEnabled: false,
  mcpMountPath: '/mcp',
  publicBaseUrl: true,
  apiNetworkRule: false,
  generatedAt: '2026-09-06T10:00:00.000Z',
  bootedAt: '2026-09-06T09:58:12.000Z',
  database: 'postgresql',
  storage: 'local',
  aiProvider: null,
} satisfies InstanceFactsResponse

describe('oauthApplicationTypeSchema', () => {
  test.each(['native', 'web'])('accepts the %s application type', (value) => {
    expect(decodeOrThrow(oauthApplicationTypeSchema)(value)).toBe(value)
  })

  test('rejects a third application type', () => {
    // RFC 7591 names exactly these two, and the console prints the value
    // verbatim into a registration body. A third label would be a body the
    // authorization server refuses, printed as though it worked.
    expect(() => decodeOrThrow(oauthApplicationTypeSchema)('desktop')).toThrow()
  })
})

describe('releaseStatusLevelSchema', () => {
  test.each(['up-to-date', 'update-available', 'security-update', 'unknown'])(
    'accepts %s',
    (value) => {
      expect(decodeOrThrow(releaseStatusLevelSchema)(value)).toBe(value)
    }
  )

  test('refuses a fifth word: "no check has answered" is an absent key, never a level', () => {
    for (const value of ['off', 'pending', '']) {
      expect(() => decodeOrThrow(releaseStatusLevelSchema)(value)).toThrow()
    }
  })
})

describe('instanceFactsResponseSchema', () => {
  describe('the engine and its releases', () => {
    const checked = {
      ...FACTS,
      engineVersion: '0.50.0',
      releaseStatus: 'security-update',
      releaseCheckedAt: '2026-09-06T09:58:14.000Z',
      latestVersion: '0.51.0',
      securityAdvisories: [
        {
          id: 'GHSA-r7q2-4m8x-9vfc',
          severity: 'high',
          summary: 'Session cookie accepted after sign-out',
          url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc',
          fixedIn: '0.51.0',
        },
      ],
    } satisfies InstanceFactsResponse

    test('carries the engine version apart from the app version, and the release facts', () => {
      expect(decodeOrThrow(instanceFactsResponseSchema)(checked)).toEqual(checked)
      expect(checked.engineVersion).not.toBe(checked.version)
    })

    test('stays decodable without any of them: every one is additive', () => {
      const parsed = decodeOrThrow(instanceFactsResponseSchema)(FACTS)
      expect(parsed.engineVersion).toBeUndefined()
      expect(parsed.releaseStatus).toBeUndefined()
    })

    test('dates a later check that failed apart from the one the status comes from', () => {
      const kept = { ...checked, releaseCheckFailedAt: '2026-09-07T10:02:41.000Z' }
      expect(decodeOrThrow(instanceFactsResponseSchema)(kept)).toEqual(kept)
      expect(
        decodeOrThrow(instanceFactsResponseSchema)(checked).releaseCheckFailedAt
      ).toBeUndefined()
      expect(() =>
        decodeOrThrow(instanceFactsResponseSchema)({ ...checked, releaseCheckFailedAt: true })
      ).toThrow()
    })

    test('says an unfixed advisory with null, and refuses one that says nothing', () => {
      const [advisory] = checked.securityAdvisories
      const unfixed = { ...checked, securityAdvisories: [{ ...advisory, fixedIn: null }] }
      expect(
        decodeOrThrow(instanceFactsResponseSchema)(unfixed).securityAdvisories?.[0]?.fixedIn
      ).toBeNull()
      const { fixedIn: _dropped, ...silent } = advisory!
      expect(() =>
        decodeOrThrow(instanceFactsResponseSchema)({ ...checked, securityAdvisories: [silent] })
      ).toThrow()
    })

    test('keeps "read, none covers it" and "not read" apart', () => {
      const update = { ...FACTS, releaseStatus: 'update-available', latestVersion: '0.51.0' }
      expect(
        decodeOrThrow(instanceFactsResponseSchema)({ ...update, securityAdvisories: [] })
          .securityAdvisories
      ).toEqual([])
      expect(decodeOrThrow(instanceFactsResponseSchema)(update).securityAdvisories).toBeUndefined()
    })
  })

  test('names the database engine by one of its two words, never by its address', () => {
    expect(
      decodeOrThrow(instanceFactsResponseSchema)({ ...FACTS, database: 'sqlite' }).database
    ).toBe('sqlite')
    expect(() =>
      decodeOrThrow(instanceFactsResponseSchema)({
        ...FACTS,
        database: 'postgres://app:secret@db:5432/app',
      })
    ).toThrow()
  })

  test('accepts the facts of a deployed multi-table instance', () => {
    expect(decodeOrThrow(instanceFactsResponseSchema)(FACTS)).toEqual(FACTS)
  })

  test('accepts an instance declaring no tables and no version', () => {
    // The zero-config posture, which is the common one. `exampleTable` is null
    // rather than absent so the config gate reading it has a value to compare.
    const parsed = decodeOrThrow(instanceFactsResponseSchema)({
      ...FACTS,
      version: null,
      exampleTable: null,
      tableCount: 0,
      tables: [],
      apiKeysEnabled: false,
      mcpToolCount: 0,
      mcpToolCountTable: 0,
    })
    expect(parsed.exampleTable).toBeNull()
    expect(parsed.tables).toEqual([])
  })

  test('accepts the native application type an http loopback origin implies', () => {
    const parsed = decodeOrThrow(instanceFactsResponseSchema)({
      ...FACTS,
      origin: 'http://localhost:3000',
      oauthApplicationType: 'native',
    })
    expect(parsed.oauthApplicationType).toBe('native')
  })

  test('carries the MCP facts the connect card needs: on or off, the mount path, a reachable BASE_URL', () => {
    // The mount path is published, not the joined address: `origin` plus a
    // path is one substitution config can make, the path itself is not.
    const parsed = decodeOrThrow(instanceFactsResponseSchema)({
      ...FACTS,
      mcpEnabled: true,
      mcpMountPath: '/api/mcp',
      publicBaseUrl: false,
    })
    expect(parsed.mcpEnabled).toBe(true)
    expect(parsed.mcpMountPath).toBe('/api/mcp')
    expect(parsed.publicBaseUrl).toBe(false)
  })

  test('rejects a read missing any MCP fact', () => {
    for (const key of ['mcpEnabled', 'mcpMountPath', 'publicBaseUrl'] as const) {
      const { [key]: _dropped, ...without } = FACTS
      expect(() => decodeOrThrow(instanceFactsResponseSchema)(without)).toThrow()
    }
  })

  test('rejects a missing origin', () => {
    const { origin: _dropped, ...withoutOrigin } = FACTS
    expect(() => decodeOrThrow(instanceFactsResponseSchema)(withoutOrigin)).toThrow()
  })

  test('drops anything a table row carries beyond its name and label', () => {
    // The response schema is the LAST thing the payload passes through, so what
    // matters is not that a stray field is refused but that it cannot reach the
    // client. A second per-table projection escaping here would eventually
    // disagree with `/api/admin/tables/overview` — exactly the drift a single
    // aggregation path exists to prevent.
    const parsed = decodeOrThrow(instanceFactsResponseSchema)({
      ...FACTS,
      tables: [{ name: 'clients', rowCount: 12 }],
    })
    expect(parsed.tables).toEqual([{ name: 'clients' }])
  })

  test("carries each table's declared name for people beside its identifier", () => {
    // The label is the APP's word for its table (the same one the overview
    // endpoint gives it), not a console word, so the facts-not-strings rule
    // admits it: the examples' comment reads it, the request line keeps `name`.
    const parsed = decodeOrThrow(instanceFactsResponseSchema)({
      ...FACTS,
      exampleTableLabel: 'Site visits',
      tables: [{ name: 'site_visits', label: 'Site visits' }, { name: 'clients' }],
    })
    expect(parsed.exampleTableLabel).toBe('Site visits')
    expect(parsed.tables).toEqual([
      { name: 'site_visits', label: 'Site visits' },
      { name: 'clients' },
    ])
  })

  test('rejects a count that is not finite', () => {
    expect(() =>
      decodeOrThrow(instanceFactsResponseSchema)({ ...FACTS, mcpToolCount: Number.NaN })
    ).toThrow()
  })

  test('carries no rendered string the console would otherwise have composed', () => {
    // The structural guard on the facts-not-strings rule. Every field below is
    // a fact the console cannot compute: a resolved origin, a derived boolean,
    // an RFC-computed enum, a count, an identifier. None is a word, a sentence,
    // or an address the config could assemble with one substitution — which is
    // why there is no `apiBaseUrl`, no `mcpEndpoint`, no `registerCurl` and no
    // `httpExamples`.
    //
    // If a future edit adds one, this fails and forces the author back to the
    // rule rather than letting the console's prose leak into a published
    // OpenAPI contract one convenient field at a time.
    const fields = Object.keys(instanceFactsResponseSchema.fields).sort()
    expect(fields).toEqual([
      'aiProvider',
      'apiKeysEnabled',
      'apiNetworkRule',
      'bootedAt',
      'database',
      'engineVersion',
      'exampleTable',
      'exampleTableLabel',
      'generatedAt',
      'latestVersion',
      'mcpEnabled',
      'mcpMountPath',
      'mcpToolCount',
      'mcpToolCountAutomation',
      'mcpToolCountTable',
      'oauthApplicationType',
      'origin',
      'publicBaseUrl',
      'releaseCheckFailedAt',
      'releaseCheckedAt',
      'releaseStatus',
      'securityAdvisories',
      'storage',
      'tableCount',
      'tables',
      'version',
    ])
  })

  test('keeps every count FLAT, because the gate that reads one names a single field', () => {
    // `visibility.record` is a `field` plus operators, with no path syntax. A
    // `counts: { table: 2 }` object would be unreachable by the gate deciding
    // whether the Data heading renders — the same trap that made a nested
    // series block bind to an empty chart.
    const counts = Object.keys(instanceFactsResponseSchema.fields).filter((key) =>
      key.toLowerCase().includes('count')
    )
    expect(counts.length).toBeGreaterThan(0)
    expect(counts.every((key) => key !== 'counts')).toBe(true)
  })
})

describe('instanceFactsQuerySchema', () => {
  test('accepts a positive limit and the omitted one', () => {
    expect(decodeOrThrow(instanceFactsQuerySchema)({ limit: '5' })).toEqual({ limit: '5' })
    expect(decodeOrThrow(instanceFactsQuerySchema)({})).toEqual({})
  })

  test('accepts a malformed limit, which the route treats as absent', () => {
    expect(decodeOrThrow(instanceFactsQuerySchema)({ limit: '-3' })).toEqual({ limit: '-3' })
  })
})
