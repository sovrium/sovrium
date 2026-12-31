/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { describe, test, expect } from 'bun:test'
import { designSystemRows } from '@/application/use-cases/admin/search'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { DESIGN_SYSTEM_NAV_CHILDREN } from '@/domain/models/app/admin/admin-data-nav'
import {
  adminSearchEntityTypes,
  adminSearchEntityTypeSchema,
  adminSearchGroupSchema,
  adminSearchResponseSchema,
  adminSearchResultSchema,
  adminSearchQuerySchema,
} from './search'

/**
 * A single valid result — the S4 allow-list projection of one index row.
 */
const validResult = {
  type: 'record' as const,
  entityId: '42',
  title: 'Zaphod Beeblebrox',
  href: '/_admin/records/contacts?record=42',
  updatedAt: '2026-06-24T08:00:00.000Z',
}

/**
 * A grouped cross-entity response: a record group + a connection group, the
 * canonical no-results body, and everything in between.
 */
const validResponse = {
  query: 'Zaphod',
  groups: [
    { type: 'record' as const, results: [validResult] },
    {
      type: 'connection' as const,
      results: [
        {
          type: 'connection' as const,
          entityId: 'zaphod-crm',
          title: 'Zaphod CRM connection',
          href: '/_admin/connections',
          updatedAt: '2026-06-24T08:00:00.000Z',
        },
      ],
    },
  ],
}

describe('adminSearchEntityTypeSchema', () => {
  test('accepts every closed entity kind', () => {
    for (const type of adminSearchEntityTypes) {
      expect(decodeSafe(adminSearchEntityTypeSchema)(type).success).toBe(true)
    }
  })

  test('spans exactly the nine documented kinds', () => {
    const actual: readonly string[] = [...adminSearchEntityTypes]
    expect(actual.toSorted()).toEqual(
      [
        'conversation',
        'connection',
        'file',
        'record',
        'run',
        'submission',
        'user',
        // The two design-system kinds. They are static rows projected from the
        // registry rather than indexed entities, and they are TWO rather than
        // one because `PER_GROUP_CAP` caps each group at 25: the 7 console
        // destinations would otherwise share a budget with 85 component types
        // and could be crowded out of the palette entirely.
        'design-console',
        'component-type',
      ].toSorted()
    )
  })

  test('the client mirror declares every kind the server can emit', () => {
    // ─── THE MIRROR IS HAND-WRITTEN, AND THAT IS DELIBERATE ────────────────
    //
    // `command-search-data.ts` re-declares this union as a string-
    // literal type instead of importing it: the island is client-bundle code,
    // and importing this module would pull Effect Schema into every page
    // that mounts the palette. The cost is that TypeScript keeps the island's union and its
    // `ENTITY_TYPE_LABELS` consistent with each other but NOT with this list.
    //
    // So a kind added here and forgotten there is not a build error — the
    // server emits a group whose `type` the island has never heard of, it
    // indexes `ENTITY_TYPE_LABELS` at a missing key, and the heading renders
    // undefined. This test is the only mechanical link between the two files.
    //
    // Read as SOURCE TEXT rather than by importing the island: importing it
    // from a domain test would invert the layer dependency this mirror exists
    // to avoid.
    const mirror = readFileSync(
      new URL(
        '../../../../../presentation/islands/command/command-search-data.ts',
        import.meta.url
      ),
      'utf8'
    )
    for (const kind of adminSearchEntityTypes) {
      expect(mirror, `the palette mirror does not declare '${kind}'`).toContain(`'${kind}'`)
    }
  })

  test('rejects an unknown entity kind', () => {
    expect(decodeSafe(adminSearchEntityTypeSchema)('page').success).toBe(false)
  })
})

describe('adminSearchResultSchema', () => {
  test('parses a valid S4 allow-list result', () => {
    expect(decodeSafe(adminSearchResultSchema)(validResult).success).toBe(true)
  })

  test('is strict — a stray (potential secret) key fails the parse (S4)', () => {
    const withSecret = { ...validResult, accessToken: 'sk_live_leak' }
    expect(decodeSafe(adminSearchResultSchema)(withSecret).success).toBe(false)
  })

  test('requires an ISO 8601 datetime for updatedAt', () => {
    const badDate = { ...validResult, updatedAt: 'not-a-date' }
    expect(decodeSafe(adminSearchResultSchema)(badDate).success).toBe(false)
  })

  test('accepts an ISO 8601 occurredAt, the moment the entity happened', () => {
    const submission = {
      type: 'submission' as const,
      entityId: '0b6f2c1e-4d7a-4e8b-9c1d-2f3a4b5c6d7e',
      title: 'Quote request',
      href: '/_admin/submissions/quote-request?record=0b6f2c1e-4d7a-4e8b-9c1d-2f3a4b5c6d7e',
      updatedAt: '2026-10-16T09:00:00.000Z',
      occurredAt: '2026-10-14T16:42:05.000Z',
    }
    expect(decodeSafe(adminSearchResultSchema)(submission).success).toBe(true)
  })

  test('leaves occurredAt optional, for kinds read from config', () => {
    // a connection is declared, not something that happened — it has no moment
    expect(decodeSafe(adminSearchResultSchema)(validResponse.groups[1]!.results[0]).success).toBe(
      true
    )
  })

  test('rejects an occurredAt that is not an ISO 8601 date-time', () => {
    const badMoment = { ...validResult, occurredAt: '14/10/2026' }
    expect(decodeSafe(adminSearchResultSchema)(badMoment).success).toBe(false)
  })

  test('rejects a missing required field', () => {
    const { href: _href, ...withoutHref } = validResult
    expect(decodeSafe(adminSearchResultSchema)(withoutHref).success).toBe(false)
  })
})

describe('adminSearchGroupSchema', () => {
  test('parses a per-type group with results', () => {
    expect(
      decodeSafe(adminSearchGroupSchema)({ type: 'record', results: [validResult] }).success
    ).toBe(true)
  })

  test('is strict — rejects a stray key', () => {
    expect(
      decodeSafe(adminSearchGroupSchema)({ type: 'record', results: [], extra: true }).success
    ).toBe(false)
  })
})

describe('adminSearchResponseSchema', () => {
  test('parses a grouped cross-entity response', () => {
    const parsed = decodeSafe(adminSearchResponseSchema)(validResponse)
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.query).toBe('Zaphod')
      expect(parsed.data.groups).toHaveLength(2)
    }
  })

  test('accepts the canonical no-results body (empty groups, still valid)', () => {
    expect(decodeSafe(adminSearchResponseSchema)({ query: 'nothing', groups: [] }).success).toBe(
      true
    )
  })

  test('is strict — rejects a stray top-level key', () => {
    expect(decodeSafe(adminSearchResponseSchema)({ ...validResponse, total: 2 }).success).toBe(
      false
    )
  })

  test('rejects a group whose result carries an unknown entity kind', () => {
    const badKind = {
      query: 'x',
      groups: [{ type: 'page', results: [] }],
    }
    expect(decodeSafe(adminSearchResponseSchema)(badKind).success).toBe(false)
  })
})

/**
 * The static design-system rows — the PROJECTION, not the vocabulary.
 *
 * ─── WHY THE PROJECTION IS TESTED FROM THE VOCABULARY'S OWN FILE ───────────
 *
 * The two are one subject: which kinds may arrive, and what actually arrives
 * under them. Split apart, the enum is tested against nothing and the rows
 * against no schema — which is exactly how a kind and its rows drift.
 *
 * The import direction is deliberately the one the mirror test above refuses.
 * That test reads the ISLAND as source text because importing client-bundle
 * code from a domain test would invert the dependency the hand-written mirror
 * exists to avoid. The use case is server code this process already loads, and
 * `eslint/boundaries.config.ts` exempts every `*.test.ts` file outright, so
 * importing it costs nothing and buys the only mechanical check that these rows
 * are the shape the schema beside them accepts.
 */
describe('designSystemRows', () => {
  // An app declaring everything a design-system page can require.
  const fullApp = {
    name: 'full',
    components: [{ name: 'hero', type: 'section' }],
    design: { voice: { tone: 'plain' }, principles: ['clarity'] },
  } as unknown as Parameters<typeof designSystemRows>[0]
  const rows = designSystemRows(fullApp)
  const consoleRows = rows.filter((row) => row.type === 'design-console')
  const typeRows = rows.filter((row) => row.type === 'component-type')

  test('projects one row per console destination, in nav order', () => {
    expect(consoleRows.map((row) => row.entityId)).toEqual(
      DESIGN_SYSTEM_NAV_CHILDREN.map((child) => child.key)
    )
  })

  test('projects no row for a page the app does not serve', () => {
    // Components, Brand and Voice each `require` something; a bare app has none.
    const bare = designSystemRows({ name: 'bare' } as Parameters<typeof designSystemRows>[0])
    expect(bare.map((row) => row.entityId)).toEqual(['overview', 'foundations'])
  })

  test('projects no component-type row — the per-type UI-kit page is gone', () => {
    // Such a row would deep-link to `/design-system/ui-kit/<type>`, which
    // answers 404. The kind stays in the wire vocabulary, unproduced.
    expect(typeRows).toEqual([])
  })

  test('points every console row into the console, with the Overview at the section root', () => {
    for (const row of consoleRows) {
      expect(row.href.startsWith('/_admin/design-system')).toBe(true)
    }
    // One page, one URL: `/design-system/overview` would leave the sidebar
    // unable to mark either address as current on the other.
    expect(consoleRows.some((row) => row.href.endsWith('/design-system'))).toBe(true)
    expect(consoleRows.some((row) => row.href.endsWith('/design-system/overview'))).toBe(false)
  })

  test('is findable by the section name, which lives in the indexed body', () => {
    // The FTS document is `title || ' ' || body`, while the response projects
    // only the four allow-listed scalars — so `body` is a haystack that is
    // never displayed, and it carries the section name.
    for (const row of rows) {
      expect(row.body.toLowerCase(), `'${row.entityId}' is not findable by section name`).toContain(
        'design'
      )
    }
  })

  test('carries no duplicate identity — a rebuild is an idempotent upsert', () => {
    // `(type, entity_id)` is unique in the index, so a duplicate here is a row
    // that silently overwrites its twin rather than an error anyone would see.
    const keys = rows.map((row) => `${row.type}:${row.entityId}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('emits only kinds the response schema accepts', () => {
    for (const row of rows) {
      expect(decodeSafe(adminSearchEntityTypeSchema)(row.type).success).toBe(true)
    }
  })
})

/**
 * The two label maps, and the split between them.
 *
 * A group heading names a SET and a row badge names one MEMBER, so they cannot
 * be the same string: rendering the plural on the heading and on every row
 * beneath it makes the section name appear N+1 times, and nothing on the page
 * can then point at the heading. Read as source text for the same reason the
 * mirror test above is.
 */
describe('the palette label maps', () => {
  const mirror = readFileSync(
    new URL('../../../../../presentation/islands/command/command-search-data.ts', import.meta.url),
    'utf8'
  )

  test('declares a separate per-result badge map', () => {
    expect(mirror).toContain('ENTITY_TYPE_BADGES')
  })

  test('badges every kind the server can emit', () => {
    // Sliced from the DECLARATION and not from the first mention: the name also
    // appears in the labels map's own doc comment, and slicing from there would
    // put the labels map inside the window and let it satisfy every assertion
    // below while the badge map was missing a kind.
    const badges = mirror.slice(mirror.indexOf('export const ENTITY_TYPE_BADGES'))
    for (const kind of adminSearchEntityTypes) {
      // Matched as a KEY rather than as a quoted literal: the formatter quotes
      // `'design-console'` because it is hyphenated and leaves `record` bare,
      // so a quoted-only search reports every unhyphenated kind as missing.
      expect(badges, `no badge for '${kind}'`).toMatch(new RegExp(`\\b${kind}'?:`))
    }
  })
})

describe('adminSearchQuerySchema', () => {
  test('accepts an absent term and a blank one — both answer empty groups', () => {
    expect(decodeOrThrow(adminSearchQuerySchema)({})).toEqual({})
    expect(decodeOrThrow(adminSearchQuerySchema)({ q: '   ' })).toEqual({ q: '   ' })
  })

  test('accepts a term longer than 200 characters, which the route never refused', () => {
    const q = 'a'.repeat(250)
    expect(decodeOrThrow(adminSearchQuerySchema)({ q })).toEqual({ q })
  })

  test('rejects a non-string term', () => {
    expect(decodeSafe(adminSearchQuerySchema)({ q: 42 }).success).toBe(false)
  })
})
