/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Context, Effect, Exit, Layer, Scope } from 'effect'
import { refinementRequestOf } from '@/domain/models/app/tables/ai-compute-build-request'
import { ServerStateLive } from '@/infrastructure/server/server-state'
import {
  AiComputeListener,
  describeRefinementFailure,
  makeAiComputeListenerLayer,
  resolveNotification,
  type AiComputeListenerDriver,
} from './ai-compute-listener'
import { readRefinementRow, type RefinementRow } from './ai-compute-writeback'
import { DatabaseUnownedLive, dialectOf, type DatabaseService } from './drizzle/layer'
import type { PgNotifyConnection } from './pg-notify-listener'
import type { AiComputeRefine } from '@/application/ports/contracts/ai-compute-refine'
import type { App } from '@/domain/models/app'

/** The listener's worker; these tests open and close the connection and never refine. */
const refineNever: AiComputeRefine = () => Effect.die('the listener tests never refine')

/**
 * The gate in front of the scoped `LISTEN` connection.
 *
 * The acquire/release contract itself is pinned next door in
 * `ai-knowledge-listener.test.ts` — the two layers are the same shape, and that
 * one's gate is pure config while this one additionally asks a materialised
 * `AiService` whether a provider is configured. What is worth pinning HERE is
 * every path that must open NO connection at all, because each of them is a
 * branch inside the layer rather than in the server wiring.
 *
 * A missed gate is not a cosmetic regression: it would open a `LISTEN` client on
 * every SQLite boot — the shipped default engine — and hold it for the life of
 * the process.
 *
 * `mock.module` is deliberately unused (process-global cache contamination, see
 * `@docs/infrastructure/testing/bun-test.md`); the driver boundary is injected.
 * `process.env.DATABASE_URL` is restored after each test because Bun runs test
 * files sequentially in one process and `getDb()` memoises the first dialect it
 * sees.
 */

const POSTGRES_URL = 'postgresql://user:pass@localhost:5432/sovrium'

const fakeClient = { fake: 'client' } as unknown as PgNotifyConnection

/** Records every `open`, and refuses to be the reason a test passes silently. */
const recordingDriver = (opened: string[]): AiComputeListenerDriver => ({
  open: (databaseUrl) => {
    opened.push(databaseUrl)
    return Promise.resolve(fakeClient)
  },
  close: () => Promise.resolve(),
})

const appWith = (fields: readonly { readonly name: string; readonly type: string }[]): App =>
  ({
    name: 'test-app',
    tables: [{ name: 'articles', fields }],
  }) as unknown as App

const buildListener = (app: App | undefined, driver: AiComputeListenerDriver) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Scope.provide(
      Layer.build(
        Layer.provide(
          makeAiComputeListenerLayer(app, refineNever, driver),
          Layer.mergeAll(DatabaseUnownedLive, ServerStateLive)
        )
      ),
      scope
    )
    return { scope, status: Context.get(context, AiComputeListener) }
  })

const expectInert = async (app: App | undefined): Promise<void> => {
  const opened: string[] = []
  await Effect.runPromise(
    Effect.gen(function* () {
      const { scope, status } = yield* buildListener(app, recordingDriver(opened))
      expect(status.listening).toBe(false)
      expect(opened).toEqual([])
      yield* Scope.close(scope, Exit.void)
    })
  )
}

describe('makeAiComputeListenerLayer', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL

  beforeEach(() => {
    process.env.DATABASE_URL = POSTGRES_URL
  })

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl
    }
  })

  describe('Given no reason to listen', () => {
    test('When there is no app Then no connection is opened', async () => {
      await expectInert(undefined)
    })

    test('When the schema declares no AI-compute field Then no connection is opened', async () => {
      await expectInert(appWith([{ name: 'body', type: 'long-text' }]))
    })

    test('When the dialect is SQLite Then no connection is opened', async () => {
      // The shipped default engine. A gate missed here leaks a `LISTEN` client on
      // every zero-config boot.
      delete process.env.DATABASE_URL
      await expectInert(appWith([{ name: 'topic', type: 'ai-categorize' }]))
    })
  })

  describe('Given an AI-compute field on Postgres', () => {
    test('When no AI provider is configured Then no connection is opened', async () => {
      // The last gate, and the only one that consults a materialised service
      // rather than the config. Unit tests run without AI provider env, so this
      // is the branch a bare `bun test:unit` actually takes — which is exactly
      // why the assertion is written on `opened` rather than on `listening`
      // alone: an inert layer and a layer that opened-then-reported-false would
      // otherwise be indistinguishable.
      await expectInert(appWith([{ name: 'topic', type: 'ai-categorize' }]))
    })
  })
})

/** A notification as the AI-field trigger sends it. */
const notification = (field: string, fingerprint: string | null = 'f'.repeat(32)) =>
  JSON.stringify({
    kind: 'generate',
    table: 'products',
    field,
    record_id: 7,
    requester: 'user-42',
    baseline_fingerprint: fingerprint,
  })

describe('resolveNotification: the refinement reads its source from the row', () => {
  const pitch = {
    id: 3,
    name: 'pitch',
    type: 'ai-generate',
    sourceFields: ['title', 'body'],
    prompt: 'Pitch {{title}}: {{body}}',
    model: 'gpt-4o-mini',
  }
  const translate = {
    id: 4,
    name: 'body_en',
    type: 'ai-translate',
    sourceFields: ['body'],
    targetLanguage: 'en',
  }
  const app = {
    name: 'shop',
    tables: [
      {
        name: 'Products',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'body', type: 'long-text' },
          pitch,
          translate,
        ],
      },
    ],
  } as unknown as App
  const longBody = '東京の倉庫から発送します。'.repeat(800)
  const stored: RefinementRow = {
    sources: { title: 'Kettle', body: longBody },
    sourceValues: { title: 'Kettle', body: longBody },
    value: 'Pitch Kettle: …',
    fingerprint: 'f'.repeat(32),
    valueText: 'Pitch Kettle: …',
  }
  const reading = (row: RefinementRow | undefined) => {
    const reads: unknown[] = []
    return {
      reads,
      readRow: async (target: unknown) => {
        reads.push(target)
        return row
      },
    }
  }

  test('builds the work item the SQLite path builds for the same row, the whole text included', async () => {
    const { reads, readRow } = reading(stored)
    const work = await resolveNotification(app, notification('pitch'), readRow)
    expect(reads).toEqual([
      { tableName: 'products', recordId: '7', fieldName: 'pitch', sourceFields: ['title', 'body'] },
    ])
    expect(work).toEqual({
      _tag: 'refine',
      input: {
        appId: 'shop',
        tableName: 'Products',
        recordId: '7',
        fieldName: 'pitch',
        kind: 'ai-generate',
        field: pitch as never,
        baselineValue: stored.value,
        showSources: expect.any(Function),
        refusesOutput: expect.any(Function),
        readAtStart: {
          sources: stored.sources,
          sourceValues: stored.sourceValues,
          value: stored.value,
          valueText: stored.valueText,
        },
        requesterId: 'user-42',
      },
    })
    if (work._tag !== 'refine') return
    const built = refinementRequestOf(work.input.field, stored.sources)
    expect(built.source.length).toBe(`Kettle ${longBody}`.length)
    expect(built.config.prompt).toBe(`Pitch Kettle: ${longBody}`)
  })

  test('a stored value whose fingerprint is not the baseline’s is skipped, before any provider call', async () => {
    const { readRow } = reading(stored)
    const work = await resolveNotification(app, notification('body_en', '0'.repeat(32)), readRow)
    expect(work).toEqual({
      _tag: 'skipped',
      key: { appId: 'shop', tableName: 'Products', recordId: '7', fieldName: 'body_en' },
    })
  })

  test('a source emptied since the notification leaves the field no status, before any provider call', async () => {
    // A later write cleared the body: the field is empty, and an empty field has no status.
    const { readRow } = reading({
      ...stored,
      sources: { title: null, body: '  ' },
      sourceValues: { title: null, body: '  ' },
      value: null,
      valueText: null,
      fingerprint: null,
    })
    expect(await resolveNotification(app, notification('body_en'), readRow)).toEqual({
      _tag: 'emptied',
      key: { appId: 'shop', tableName: 'Products', recordId: '7', fieldName: 'body_en' },
    })
  })

  test('a deleted record runs nothing', async () => {
    const { readRow } = reading(undefined)
    expect(await resolveNotification(app, notification('body_en'), readRow)).toEqual({
      _tag: 'none',
    })
  })

  test('a field the config no longer declares reads nothing and runs nothing', async () => {
    const { reads, readRow } = reading(stored)
    expect(await resolveNotification(app, notification('gone'), readRow)).toEqual({ _tag: 'none' })
    expect(await resolveNotification(app, 'not json', readRow)).toEqual({ _tag: 'none' })
    expect(reads).toEqual([])
  })

  test('a NULL baseline and a NULL stored value match', async () => {
    const { readRow } = reading({ ...stored, fingerprint: null })
    const work = await resolveNotification(app, notification('body_en', null), readRow)
    expect(work._tag).toBe('refine')
  })
})

describe('readRefinementRow', () => {
  test('binds the record id, quotes every identifier, and fingerprints the text form in the database', async () => {
    const queries: unknown[] = []
    const client = {
      execute: async (query: unknown) => {
        queries.push(query)
        return [
          {
            'source:body': 'whole text',
            'refinement:value': 'baseline',
            'refinement:fingerprint': 'a'.repeat(32),
            'refinement:text': 'baseline',
            'stored:body': 'whole text',
          },
        ]
      },
    }
    const database = { client, dialect: dialectOf('postgres') } as unknown as DatabaseService
    const row = await readRefinementRow(database, {
      tableName: 'products',
      recordId: "7'; --",
      fieldName: 'body_en',
      sourceFields: ['body'],
    })
    expect(row).toEqual({
      sources: { body: 'whole text' },
      sourceValues: { body: 'whole text' },
      value: 'baseline',
      fingerprint: 'a'.repeat(32),
      valueText: 'baseline',
    })
    const compiled = new PgDialect().sqlToQuery(queries[0] as never)
    expect(compiled.sql).toContain('"body"::text AS "source:body"')
    expect(compiled.sql).toContain('md5("body_en"::text)')
    expect(compiled.sql).toContain('FROM "products"')
    expect(compiled.sql).toContain('WHERE id = $1')
    expect(compiled.params).toEqual(["7'; --"])
  })
})

describe('an AI tag field on PostgreSQL is refined into a list of tags', () => {
  test('the work item is a tag refinement whatever kind the trigger names, so the reply is stored as a list', async () => {
    const labels = {
      id: 2,
      name: 'labels',
      type: 'ai-tag',
      sourceFields: ['body'],
      tags: ['urgent', 'vip', 'refund'],
    }
    const app = {
      name: 'desk',
      tables: [{ name: 'tickets', fields: [{ id: 1, name: 'body', type: 'long-text' }, labels] }],
    } as unknown as App
    // The tag trigger names its work `categorize`, the classification prompt it shares.
    const raw = JSON.stringify({
      kind: 'categorize',
      table: 'tickets',
      field: 'labels',
      record_id: 3,
      baseline_fingerprint: 'b'.repeat(32),
    })
    const row: RefinementRow = {
      sources: { body: 'Urgent refund for a VIP' },
      sourceValues: { body: 'Urgent refund for a VIP' },
      value: ['urgent'],
      fingerprint: 'b'.repeat(32),
      valueText: '["urgent"]',
    }
    const work = await resolveNotification(app, raw, async () => row)
    expect(work._tag).toBe('refine')
    if (work._tag !== 'refine') return
    expect(work.input.kind).toBe('ai-tag')
    expect(refinementRequestOf(work.input.field, row.sources).config.categories).toEqual([
      'urgent',
      'vip',
      'refund',
    ])
  })
})

describe('describeRefinementFailure', () => {
  const failure = { step: 'write-value' as const, cause: new Error('Connection closed') }

  test('a failure while the server runs is an error naming the step and the database code', () => {
    expect(describeRefinementFailure(failure, false)).toEqual({
      level: 'error',
      message: '[ai-compute] refinement program failed at write-value, database code none',
    })
  })

  test('a failure once the listener stopped is a debug line saying the server stopped', () => {
    const report = describeRefinementFailure(failure, true)
    expect(report.level).toBe('debug')
    expect(report.message).toContain('at write-value, database code none')
    expect(report.message).toContain('the server stopped while it ran')
  })

  test('the driver error itself never reaches the line', () => {
    const quoting = { step: 'write-value' as const, cause: new Error('value "secret" refused') }
    expect(describeRefinementFailure(quoting, false).message).not.toContain('secret')
    expect(describeRefinementFailure(quoting, true).message).not.toContain('secret')
  })
})
