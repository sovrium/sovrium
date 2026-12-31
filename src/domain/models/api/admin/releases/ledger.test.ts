/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeSafe, decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  engineMigrationEntrySchema,
  releaseDetailResponseSchema,
  releaseSummarySchema,
  releasesListResponseSchema,
  schemaChangeEntrySchema,
} from './ledger'

/**
 * Unit tier for the boot ledger's wire contract.
 *
 * What this tier sees that `specs/admin/releases/ledger.spec.ts` cannot: the
 * REJECTIONS. Every row the endpoint serves is written by the boot path, so an
 * HTTP caller has no way to make it publish a malformed timestamp, a missing
 * count or a nested object — those are producer bugs, and this schema is the
 * only thing between one and a published response.
 *
 * The two shapes worth pinning hardest are the BASELINE row and an EMPTY
 * ledger, because both are states every instance passes through exactly once
 * and neither is what a developer has in front of them while writing the
 * handler.
 */

const BOOTED = '2026-09-16T08:14:02.000Z'
const EARLIER = '2026-09-15T17:02:44.000Z'
const READ_AT = '2026-09-16T09:41:17.330Z'

/** The seven derived counts, all zero — spread into the fixtures below. */
const zeroStats = {
  added: 0,
  removed: 0,
  tables: 0,
  fields: 0,
  automations: 0,
  agents: 0,
  links: 0,
}

/**
 * The baseline row: the first boot of an instance.
 *
 * Both `previous*` fields are null TOGETHER. That pairing is the claim — a
 * baseline carrying a previous hash would mean the ledger invented a side of a
 * diff that never booted, which is the bound ADR-022 A6 draws.
 */
const baselineRow = {
  id: '018f2c7a-7b41-7c2e-9f3d-2b6c1a04e5d7',
  version: '1.0.0',
  engineVersion: '0.24.0',
  previousEngineVersion: null,
  configHash: '0123456789ab',
  previousConfigHash: null,
  bootedAt: EARLIER,
  bootedBy: 'sovrium start',
  current: false,
  summary: 'Initial configuration recorded',
  ...zeroStats,
  engineMigrationCount: 15,
  schemaChangeCount: 2,
}

/** A later boot: a page was added, so the chain points back at the baseline. */
const changedRow = {
  id: '018f2c7a-9e10-7a55-8c11-44b90de6f3a2',
  version: '1.1.0',
  engineVersion: '0.24.0',
  previousEngineVersion: '0.24.0',
  configHash: 'fedcba987654',
  previousConfigHash: '0123456789ab',
  bootedAt: BOOTED,
  bootedBy: 'embedded',
  current: true,
  summary: '1 page added',
  ...zeroStats,
  added: 6,
  engineMigrationCount: 0,
  schemaChangeCount: 0,
}

const populatedList = {
  releases: [changedRow, baselineRow],
  total: 2,
  since: EARLIER,
  engineMigrations: 15,
  schemaChanges: 2,
  currentVersion: '1.1.0',
  currentHash: 'fedcba987654',
  generatedAt: READ_AT,
}

/**
 * The ledger before the capture step has ever run — which an operator can
 * genuinely reach, because the read is mounted before the first changed boot
 * on a database restored from elsewhere.
 */
const emptyList = {
  releases: [],
  total: 0,
  since: null,
  engineMigrations: 0,
  schemaChanges: 0,
  currentVersion: null,
  currentHash: null,
  generatedAt: READ_AT,
}

const baselineDetail = {
  ...baselineRow,
  previousBootedAt: null,
  engineMigrations: [
    { folder: '20260602205447_icy_northstar', appliedAt: EARLIER, statements: 41 },
  ],
  schemaChanges: [
    { statement: 'CREATE TABLE "quotes" (...)', table: 'quotes', appliedAt: EARLIER },
    {
      statement: 'CREATE INDEX "quotes_owner_idx" ON "quotes" ("owner_id")',
      table: 'quotes',
      appliedAt: EARLIER,
    },
  ],
  diff: [],
  generatedAt: READ_AT,
}

const changedDetail = {
  ...changedRow,
  previousBootedAt: EARLIER,
  engineMigrations: [],
  schemaChanges: [],
  diff: ['@@ pages @@', '+  - name: Quotes', '+    path: /quotes', '   - name: Status'],
  generatedAt: READ_AT,
}

describe('releaseSummarySchema', () => {
  test('accepts the baseline row, with both previous fields null together', () => {
    const result = decodeOrThrow(releaseSummarySchema)(baselineRow)

    expect(result.previousConfigHash).toBeNull()
    expect(result.previousEngineVersion).toBeNull()
    expect(result.current).toBe(false)
    expect(result.engineMigrationCount).toBe(15)
  })

  test('accepts a later row whose previous hash names the boot before it', () => {
    const result = decodeOrThrow(releaseSummarySchema)(changedRow)

    expect(result.previousConfigHash).toBe('0123456789ab')
    expect(result.added).toBe(6)
    expect(result.current).toBe(true)
  })

  test('carries the engine and its migrations as readings, the migrations absent when none ran', () => {
    const result = decodeOrThrow(releaseSummarySchema)({
      ...baselineRow,
      engineLabel: 'Sovrium 0.39.1',
      engineMigrationsLabel: '15 migrations moteur appliquées',
    })
    expect(result.engineLabel).toBe('Sovrium 0.39.1')
    expect(result.engineMigrationsLabel).toBe('15 migrations moteur appliquées')
    expect(decodeOrThrow(releaseSummarySchema)(changedRow).engineMigrationsLabel).toBeUndefined()
    expect(
      decodeSafe(releaseSummarySchema)({ ...changedRow, engineMigrationsLabel: '' }).success
    ).toBe(false)
  })

  test('accepts a row from a configuration that declares no version', () => {
    // Most configurations declare none. The ledger still records the boot,
    // keyed on the config hash — so a null `version` must not be a rejection.
    const result = decodeOrThrow(releaseSummarySchema)({ ...changedRow, version: null })
    expect(result.version).toBeNull()
  })

  test('rejects a missing count rather than publishing a row with a hole in it', () => {
    // `schemaChangeCount` is what the list's `schemaChanges` total is summed
    // from. Absent, it reads as `undefined`, the sum reads `NaN`, and the page
    // renders a total nobody can explain.
    const { schemaChangeCount: _dropped, ...withoutCount } = changedRow
    const result = decodeSafe(releaseSummarySchema)(withoutCount)
    expect(result.success).toBe(false)
  })

  test('rejects a non-finite count', () => {
    // `Schema.Finite`, not `Schema.Number`: v4 renders a bare number as a union
    // admitting the strings "Infinity" and "NaN", and a count that serialises
    // as "NaN" is a 200 carrying nonsense.
    expect(decodeSafe(releaseSummarySchema)({ ...changedRow, added: NaN }).success).toBe(false)
    expect(
      decodeSafe(releaseSummarySchema)({ ...changedRow, engineMigrationCount: Infinity }).success
    ).toBe(false)
  })

  test('rejects a boot time that is not an ISO 8601 date-time', () => {
    // The list is ordered by this value and the console parses it. A
    // "2026-09-16 08:14:02" with a space parses to Invalid Date in some
    // engines and sorts to the top in others.
    expect(decodeSafe(releaseSummarySchema)({ ...changedRow, bootedAt: '' }).success).toBe(false)
    expect(
      decodeSafe(releaseSummarySchema)({ ...changedRow, bootedAt: '2026-09-16 08:14:02' }).success
    ).toBe(false)
  })

  test('rejects `current` as a truthy string', () => {
    // Exactly one row is current. A `"false"` string is truthy, and the console
    // would mark every row as the running one.
    expect(decodeSafe(releaseSummarySchema)({ ...changedRow, current: 'false' }).success).toBe(
      false
    )
  })
})

describe('releasesListResponseSchema', () => {
  test('accepts a populated ledger, newest first', () => {
    const result = decodeOrThrow(releasesListResponseSchema)(populatedList)

    expect(result.total).toBe(2)
    expect(result.releases).toHaveLength(2)
    expect(result.currentHash).toBe('fedcba987654')
    expect(result.since).toBe(EARLIER)
  })

  test('accepts an empty ledger with every derived field null or zero', () => {
    const result = decodeOrThrow(releasesListResponseSchema)(emptyList)

    expect(result.releases).toEqual([])
    expect(result.total).toBe(0)
    expect(result.since).toBeNull()
    expect(result.currentVersion).toBeNull()
    expect(result.currentHash).toBeNull()
  })

  test('the totals sit FLAT beside the rows, never nested', () => {
    // The console binds `$record.total` and `$record.schemaChanges`, which
    // cannot reach into a nested object. A "let us group the totals" refactor
    // would decode fine and then bind to nothing, rendering an empty strip
    // with no error anywhere — so assert the shape itself.
    const result = decodeOrThrow(releasesListResponseSchema)(populatedList)

    const nestedScalars = Object.entries(result).filter(
      ([key, value]) => key !== 'releases' && typeof value === 'object' && value !== null
    )
    expect(nestedScalars).toEqual([])
  })

  test('rejects `since` as an empty string — absence is spelled null', () => {
    // Two spellings for "this ledger holds nothing" is how a client comes to
    // read one of them as a third state.
    expect(decodeSafe(releasesListResponseSchema)({ ...emptyList, since: '' }).success).toBe(false)
  })

  test('rejects a missing `generatedAt`', () => {
    const { generatedAt: _dropped, ...withoutStamp } = populatedList
    expect(decodeSafe(releasesListResponseSchema)(withoutStamp).success).toBe(false)
  })
})

describe('releaseDetailResponseSchema', () => {
  test('accepts the baseline row: an EMPTY diff and no previous side', () => {
    // Not the whole configuration rendered as `+` lines. A6 requires both
    // sides of a diff to be boots that happened, and the baseline has no other
    // side — so empty is the only honest answer.
    const result = decodeOrThrow(releaseDetailResponseSchema)(baselineDetail)

    expect(result.diff).toEqual([])
    expect(result.previousBootedAt).toBeNull()
    expect(result.previousConfigHash).toBeNull()
    expect(result.engineMigrations).toHaveLength(1)
    expect(result.schemaChanges).toHaveLength(2)
  })

  test('accepts a changed row carrying unified diff lines', () => {
    const result = decodeOrThrow(releaseDetailResponseSchema)(changedDetail)

    expect(result.previousBootedAt).toBe(EARLIER)
    expect(result.diff.some((line) => line.startsWith('@@'))).toBe(true)
    expect(result.engineMigrations).toEqual([])
  })

  describe('`previousUnavailable` — present means pruned, and absent is healthy', () => {
    test('is absent on a row whose predecessor is still retained', () => {
      const result = decodeOrThrow(releaseDetailResponseSchema)(changedDetail)
      expect(result.previousUnavailable).toBeUndefined()
    })

    test('is true when retention has dropped the other side of the diff', () => {
      const result = decodeOrThrow(releaseDetailResponseSchema)({
        ...changedDetail,
        diff: [],
        previousUnavailable: true,
      })
      expect(result.previousUnavailable).toBe(true)
      expect(result.diff).toEqual([])
    })

    test('accepts the key PRESENT and undefined, not only absent', () => {
      // `optionalField`, not `Schema.optionalKey`. The handler builds its
      // response as an explicit allow-list object with every key present, so an
      // unset flag arrives as a present `undefined` — which exact-optional
      // rejects with a 500 on the encode side. This is the Effect 4 trap the
      // combinator exists for; asserting it here is what keeps a later
      // "simplify to optionalKey" from shipping.
      const result = decodeOrThrow(releaseDetailResponseSchema)({
        ...changedDetail,
        previousUnavailable: undefined,
      })
      expect(result.previousUnavailable).toBeUndefined()
    })

    test('rejects a non-boolean flag', () => {
      expect(
        decodeSafe(releaseDetailResponseSchema)({ ...changedDetail, previousUnavailable: 'yes' })
          .success
      ).toBe(false)
    })
  })

  test('rejects a diff that is a single blob rather than lines', () => {
    // The console renders line by line, colouring on the leading character. A
    // string decodes as an iterable of characters in enough places that this
    // is worth refusing outright.
    expect(
      decodeSafe(releaseDetailResponseSchema)({ ...changedDetail, diff: '@@ pages @@\n+ Quotes' })
        .success
    ).toBe(false)
  })

  test('rejects a missing diff — empty is a claim, absent is a hole', () => {
    const { diff: _dropped, ...withoutDiff } = changedDetail
    expect(decodeSafe(releaseDetailResponseSchema)(withoutDiff).success).toBe(false)
  })
})

describe('engineMigrationEntrySchema', () => {
  test('accepts a real drizzle v1 folder with its statement count', () => {
    const result = decodeOrThrow(engineMigrationEntrySchema)({
      folder: '20260916173103_careful_madripoor',
      appliedAt: BOOTED,
      statements: 3,
    })

    expect(result.folder).toBe('20260916173103_careful_madripoor')
    expect(result.statements).toBe(3)
  })

  test('rejects an entry with no application time', () => {
    // A fabricated application time is exactly the more precise-looking lie
    // the ledger is written to avoid; the reader drops such a row instead.
    const result = decodeSafe(engineMigrationEntrySchema)({
      folder: '20260916173103_careful_madripoor',
      statements: 3,
    })
    expect(result.success).toBe(false)
  })

  test('rejects a non-finite statement count', () => {
    expect(
      decodeSafe(engineMigrationEntrySchema)({
        folder: '20260916173103_careful_madripoor',
        appliedAt: BOOTED,
        statements: NaN,
      }).success
    ).toBe(false)
  })
})

describe('schemaChangeEntrySchema', () => {
  const addColumn = {
    statement: 'ALTER TABLE "quotes" ADD COLUMN "total" numeric',
    table: 'quotes',
    appliedAt: BOOTED,
  }

  test('accepts a derived DDL statement named against its table', () => {
    const result = decodeOrThrow(schemaChangeEntrySchema)(addColumn)

    expect(result.table).toBe('quotes')
    expect(result.statement).toContain('ADD COLUMN')
    expect(result.appliedAt).toBe(BOOTED)
  })

  test('rejects a statement with no table to attribute it to', () => {
    // The detail read groups by table; an unattributed statement would be
    // rendered under no heading at all.
    const { table: _dropped, ...unattributed } = addColumn
    expect(decodeSafe(schemaChangeEntrySchema)(unattributed).success).toBe(false)
  })

  test('rejects a statement with no boot timestamp', () => {
    // `appliedAt` is the row's own `bootedAt` — there is no per-statement time
    // to be had, so an entry without one has lost which boot derived it.
    const { appliedAt: _dropped, ...undated } = addColumn
    expect(decodeSafe(schemaChangeEntrySchema)(undated).success).toBe(false)
  })
})
