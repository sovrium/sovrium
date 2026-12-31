/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DatabaseError, StaleWriteError } from '@/domain/errors'
import { hasArmedUpdateTrigger } from './armed-update-trigger'
import { mergeAiBaseline } from './record-update-judged-row'
import {
  applyPublishedAtConvention,
  orchestrateRecordUpdate,
  type RecordUpdateSteps,
  type StoredRow,
  type UpdatedRecord,
} from './record-update-orchestration'
import { collectReplacedAttachments } from './record-update-replaced'
import type {
  InTransactionDrafts,
  InTransactionRuleJudge,
} from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { JudgedFile } from '@/application/use-cases/buckets/stored-file-removal-right'
import type { App } from '@/domain/models/app'

const updateAutomation = {
  name: 'log-document-change',
  triggers: [{ type: 'record', table: 'documents', events: ['update'] }],
  actions: [],
}

const appWith = (automations: readonly unknown[] = []): App =>
  ({
    name: 'documents-app',
    tables: [
      {
        id: 1,
        name: 'documents',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'file', type: 'single-attachment' },
          { id: 3, name: 'cover', type: 'single-attachment' },
          { id: 4, name: 'status', type: 'single-select', options: ['draft', 'published'] },
          { id: 5, name: 'published_at', type: 'datetime' },
        ],
      },
    ],
    automations,
  }) as unknown as App

const NOW = '2026-10-06T09:30:00.000Z'

const written = (fields: StoredRow): UpdatedRecord =>
  ({
    ...fields,
    id: '1',
    fields,
    createdAt: '2026-10-01T08:00:00.000Z',
    updatedAt: '2026-10-06T09:30:00.000Z',
  }) as UpdatedRecord

interface Recorder {
  readonly calls: string[]
  readonly writes: StoredRow[]
  readonly letGo: JudgedFile[]
  readonly automationPrevious: (StoredRow | undefined)[]
}

/** Steps that record the order they run in, with a configurable write outcome. */
const recordingSteps = (
  previous: StoredRow | undefined,
  outcome: Effect.Effect<UpdatedRecord, StaleWriteError>
): { readonly steps: RecordUpdateSteps<StaleWriteError, never>; readonly log: Recorder } => {
  const log: Recorder = { calls: [], writes: [], letGo: [], automationPrevious: [] }
  const step = (name: string) => Effect.sync(() => void log.calls.push(name))
  return {
    log,
    steps: {
      loadPausedNames: step('pauses').pipe(Effect.as(new Set<string>())),
      readRow: step('read').pipe(Effect.as(previous)),
      authorizeRules: () => step('rules').pipe(Effect.as(undefined)),
      readPreviousLinks: (row) => Effect.succeed(row),
      write: (fields) =>
        step('write').pipe(
          Effect.tap(() => Effect.sync(() => void log.writes.push(fields))),
          Effect.andThen(outcome),
          Effect.map((value) => ({ value, changes: [], deliveryIds: ['delivery-1'] }))
        ),
      dispatchAutomations: (input) =>
        step('automations').pipe(
          Effect.tap(() =>
            Effect.sync(() => void log.automationPrevious.push(input.previousRecord))
          )
        ),
      deliverWebhooks: () => step('webhooks'),
      signalAiCompute: () => step('ai-compute'),
      removeLetGo: (refs) =>
        step('remove-let-go').pipe(
          Effect.tap(() => Effect.sync(() => void log.letGo.push(...refs)))
        ),
    },
  }
}

const step = (log: Recorder, name: string) => Effect.sync(() => void log.calls.push(name))

const run = (
  app: App,
  fields: StoredRow,
  steps: RecordUpdateSteps<StaleWriteError | DatabaseError, never>
) =>
  Effect.runPromise(
    Effect.result(
      orchestrateRecordUpdate(
        {
          app,
          tableName: 'documents',
          fields,
          isSqlite: false,
          userId: 'u1',
          nowIso: NOW,
        },
        steps
      )
    )
  )

/** A judge that refuses nothing: what the rules step hands the write. */
const judge: InTransactionRuleJudge = () => undefined

describe('orchestrateRecordUpdate', () => {
  test('a table without an update automation: read, write, webhooks, AI, cleanup — in that order', async () => {
    const previous = { id: 1, title: 'Bail', file: 'old-key' }
    const { steps, log } = recordingSteps(previous, Effect.succeed(written({ file: 'new-key' })))

    await run(appWith(), { file: 'new-key' }, steps)

    expect(log.calls).toEqual([
      'pauses',
      'read',
      'rules',
      'write',
      'webhooks',
      'ai-compute',
      'remove-let-go',
    ])
  })

  test('a table watched by an update automation dispatches it after the write and before the webhooks', async () => {
    const previous = { id: 1, title: 'Bail', file: 'old-key' }
    const { steps, log } = recordingSteps(previous, Effect.succeed(written({ file: 'new-key' })))

    await run(appWith([updateAutomation]), { file: 'new-key' }, steps)

    expect(log.calls).toEqual([
      'pauses',
      'read',
      'rules',
      'write',
      'automations',
      'webhooks',
      'ai-compute',
      'remove-let-go',
    ])
    expect(log.automationPrevious).toEqual([previous])
  })

  test('an armed update reads the previous links before the write and hands them to the runs', async () => {
    const previous = { id: 1, title: 'Bail' }
    const { steps, log } = recordingSteps(previous, Effect.succeed(written({ topics: ['3'] })))
    const linked = {
      ...steps,
      readPreviousLinks: (row: StoredRow) =>
        Effect.sync(() => void log.calls.push('previous-links')).pipe(
          Effect.as({ ...row, topics: ['1', '2'] })
        ),
    }

    await run(appWith([updateAutomation]), { topics: ['3'] }, linked)

    expect(log.calls.slice(0, 5)).toEqual(['pauses', 'read', 'rules', 'previous-links', 'write'])
    expect(log.automationPrevious).toEqual([{ ...previous, topics: ['1', '2'] }])
  })

  test('a column another write changed between the read and this write reaches the runs unchanged', async () => {
    // Read before the transaction: the first title. Committed meanwhile by another
    // write (an AI refinement): the second. This write changes only the status.
    const previous = { id: 1, title: 'First', status: 'draft' }
    const { steps, log } = recordingSteps(previous, Effect.succeed(written({})))
    const raced = {
      ...steps,
      write: () =>
        Effect.succeed({
          value: written({ title: 'Second', status: 'published' }),
          changes: [
            {
              ...{ tableName: 'documents', event: 'update' as const, recordId: '1' },
              previous: { id: 1, title: 'Second', status: 'draft' },
              row: { id: 1, title: 'Second', status: 'published' },
            },
          ],
          deliveryIds: [],
        }),
    }

    await run(appWith([updateAutomation]), { status: 'published' }, raced)

    expect(log.automationPrevious).toEqual([{ id: 1, title: 'Second', status: 'draft' }])
  })

  test('an update nothing watches reads no previous links', async () => {
    const { steps, log } = recordingSteps({ id: 1 }, Effect.succeed(written({ title: 'x' })))
    const linked = {
      ...steps,
      readPreviousLinks: (row: StoredRow) =>
        Effect.sync(() => void log.calls.push('previous-links')).pipe(Effect.as(row)),
    }

    await run(appWith(), { title: 'x' }, linked)

    expect(log.calls).not.toContain('previous-links')
  })

  test('the replaced file is deleted whether or not an automation watches the table', async () => {
    const previous = { id: 1, file: 'old-key' }
    const plain = recordingSteps(previous, Effect.succeed(written({ file: 'new-key' })))
    const watched = recordingSteps(previous, Effect.succeed(written({ file: 'new-key' })))

    await run(appWith(), { file: 'new-key' }, plain.steps)
    await run(appWith([updateAutomation]), { file: 'new-key' }, watched.steps)

    const expected = [{ key: 'old-key', bucket: 'system' }]
    expect(plain.log.letGo).toEqual(expected)
    expect(watched.log.letGo).toEqual(expected)
  })

  test('a paused automation takes the same path as no automation', async () => {
    const { steps, log } = recordingSteps({ id: 1 }, Effect.succeed(written({ title: 'x' })))
    const pausedSteps = {
      ...steps,
      loadPausedNames: Effect.succeed(new Set([updateAutomation.name])),
    }

    await run(appWith([updateAutomation]), { title: 'x' }, pausedSteps)

    expect(log.calls).not.toContain('automations')
  })

  test('a write that touched no row runs no webhook, AI signal or cleanup', async () => {
    const { steps, log } = recordingSteps(
      { id: 1, file: 'old-key' },
      Effect.succeed({} as UpdatedRecord)
    )

    const result = await run(appWith(), { file: 'new-key' }, steps)

    expect(result._tag).toBe('Success')
    expect(result._tag === 'Success' ? result.success : 'failed').toBeUndefined()
    expect(log.calls).toEqual(['pauses', 'read', 'rules', 'write'])
  })

  test('a stale write fails with its own error and runs no side effect', async () => {
    const stale = new StaleWriteError('stale', '1')
    const { steps, log } = recordingSteps({ id: 1, file: 'old-key' }, Effect.fail(stale))

    const result = await run(appWith([updateAutomation]), { file: 'new-key' }, steps)

    expect(result._tag).toBe('Failure')
    expect(log.calls).toEqual(['pauses', 'read', 'rules', 'write'])
  })

  test('a stored row that cannot be read fails the update before its rules and its write', async () => {
    const unreadable = new DatabaseError('connection reset')
    const { steps, log } = recordingSteps(
      { id: 1, file: 'old-key' },
      Effect.succeed(written({ file: 'new-key' }))
    )
    const failing = {
      ...steps,
      readRow: Effect.sync(() => void log.calls.push('read')).pipe(
        Effect.andThen(Effect.fail(unreadable))
      ),
    }

    const result = await run(appWith([updateAutomation]), { file: 'new-key' }, failing)

    expect(result._tag).toBe('Failure')
    expect(result._tag === 'Failure' ? result.failure : undefined).toBe(unreadable)
    expect(log.calls).toEqual(['pauses', 'read'])
    expect(log.writes).toEqual([])
  })

  test('a change the business rules refuse fails before the write and runs no side effect', async () => {
    const refusal = new StaleWriteError('refused by a rule', '1')
    const { steps, log } = recordingSteps(
      { id: 1, file: 'old-key' },
      Effect.succeed(written({ file: 'new-key' }))
    )
    const ruled = { ...steps, authorizeRules: () => Effect.fail(refusal) }

    const result = await run(appWith([updateAutomation]), { file: 'new-key' }, ruled)

    expect(result._tag).toBe('Failure')
    expect(log.calls).toEqual(['pauses', 'read'])
  })

  test('the rules judge the row as it stood and the change as the caller sent it', async () => {
    const judged: (readonly [StoredRow | undefined, StoredRow])[] = []
    const previous = { id: 1, status: 'draft' }
    const { steps } = recordingSteps(previous, Effect.succeed(written({ status: 'published' })))
    const ruled = {
      ...steps,
      authorizeRules: (row: StoredRow | undefined, fields: StoredRow) =>
        Effect.sync(() => void judged.push([row, fields])).pipe(Effect.as(undefined)),
    }

    await run(appWith(), { status: 'published' }, ruled)

    expect(judged).toEqual([[previous, { status: 'published' }]])
  })

  test('the write is handed the rules the rules step answered, to judge again inside its transaction', async () => {
    const handed: (InTransactionRuleJudge | undefined)[] = []
    const { steps, log } = recordingSteps(
      { id: 1, status: 'draft' },
      Effect.succeed(written({ status: 'published' }))
    )
    const ruled: RecordUpdateSteps<StaleWriteError, never> = {
      ...steps,
      authorizeRules: () => step(log, 'rules').pipe(Effect.as(judge)),
      write: (fields, given) =>
        Effect.sync(() => void handed.push(given)).pipe(Effect.andThen(steps.write(fields, given))),
    }

    await run(appWith(), { status: 'published' }, ruled)

    expect(handed).toEqual([judge])
    expect(log.calls.slice(0, 4)).toEqual(['pauses', 'read', 'rules', 'write'])
  })

  test('the write carries the published_at stamp computed from the row it read', async () => {
    const { steps, log } = recordingSteps(
      { id: 1, status: 'draft' },
      Effect.succeed(written({ status: 'published' }))
    )

    await run(appWith(), { status: 'published' }, steps)

    expect(log.writes).toEqual([{ status: 'published', published_at: NOW }])
  })

  test('without a previous row nothing is cleaned up and automations get no previous record', async () => {
    const { steps, log } = recordingSteps(undefined, Effect.succeed(written({ file: 'new-key' })))

    await run(appWith([updateAutomation]), { file: 'new-key' }, steps)

    expect(log.calls).not.toContain('remove-let-go')
    expect(log.automationPrevious).toEqual([undefined])
  })
})

describe('applyPublishedAtConvention', () => {
  const scope = { app: appWith(), tableName: 'documents' }

  test('stamps the first publication', () => {
    expect(
      applyPublishedAtConvention(scope, { status: 'draft' }, { status: 'published' }, NOW)
    ).toEqual({
      status: 'published',
      published_at: NOW,
    })
  })

  test('keeps the date of a row that was already published', () => {
    const fields = { status: 'published' }
    expect(applyPublishedAtConvention(scope, { status: 'published' }, fields, NOW)).toBe(fields)
  })

  test('a value the caller sent wins', () => {
    const fields = { status: 'published', published_at: '2026-01-01T00:00:00.000Z' }
    expect(applyPublishedAtConvention(scope, undefined, fields, NOW)).toBe(fields)
  })

  test('a table without both conventional fields is left alone', () => {
    const bare = { name: 'a', tables: [{ id: 1, name: 'documents', fields: [] }] } as unknown as App
    const fields = { status: 'published' }
    expect(
      applyPublishedAtConvention({ app: bare, tableName: 'documents' }, undefined, fields, NOW)
    ).toBe(fields)
  })
})

describe('collectReplacedAttachments', () => {
  const scope = { app: appWith(), tableName: 'documents' }

  test('names the previous key of each attachment field the write changes', () => {
    expect(
      collectReplacedAttachments(scope, { file: 'a', cover: 'b' }, { file: 'c', cover: 'b' })
    ).toEqual([{ key: 'a', bucket: 'system' }])
  })

  test('a cleared field replaces its file too', () => {
    expect(collectReplacedAttachments(scope, { file: 'a' }, { file: null })).toEqual([
      { key: 'a', bucket: 'system' },
    ])
  })

  test('a value naming the same file in another shape lets nothing go', () => {
    const key = '0a9d6a1c-1111-4c1e-9a77-2f1f0f7a1b2c-devis été.pdf'
    const url = `/api/buckets/system/files/${encodeURIComponent(key)}`
    const signed = `/api/buckets/system/signed?path=${encodeURIComponent(key)}&expires=1`
    const shapes = [key, url, { key }, { url }, { signedUrl: signed }, JSON.stringify({ url })]
    shapes.forEach((held) => {
      shapes.forEach((sent) => {
        expect(collectReplacedAttachments(scope, { file: held }, { file: sent })).toEqual([])
      })
      expect(collectReplacedAttachments(scope, { file: held }, { file: null })).toEqual([
        { key, bucket: 'system' },
      ])
    })
  })

  test('a field the write does not name, or that held nothing, replaces nothing', () => {
    expect(collectReplacedAttachments(scope, { file: 'a', cover: '' }, { cover: 'z' })).toEqual([])
  })
})

describe('mergeAiBaseline', () => {
  test('is a no-op off SQLite', () => {
    const fields = { title: 'x' }
    expect(
      mergeAiBaseline({ app: appWith(), tableName: 'documents' }, fields, undefined, false)
    ).toBe(fields)
  })
})

describe('hasArmedUpdateTrigger', () => {
  test('ignores automations on other tables or other events', () => {
    const other = {
      ...updateAutomation,
      triggers: [{ type: 'record', table: 'invoices', events: ['update'] }],
    }
    const create = {
      ...updateAutomation,
      triggers: [{ type: 'record', table: 'documents', events: ['create'] }],
    }
    expect(
      hasArmedUpdateTrigger({ app: appWith([other, create]), tableName: 'documents' }, new Set())
    ).toBe(false)
    expect(
      hasArmedUpdateTrigger({ app: appWith([updateAutomation]), tableName: 'documents' }, new Set())
    ).toBe(true)
  })
})

/**
 * An article whose summary an AI field drafts from its body, on create and on
 * update. The early read (before the write's transaction) and the row the
 * transaction reads can differ: another write committed in between.
 */
const articlesApp = {
  name: 'articles-app',
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'], computeOn: 'both' },
      ],
    },
  ],
} as unknown as App

interface InTransactionRun {
  /** What the write stored: the change, and the drafts judged on the transaction's row. */
  readonly stored: StoredRow[]
  readonly drafts: (InTransactionDrafts | undefined)[]
  /** The row the AI signal was judged against. */
  readonly signalledOld: (StoredRow | undefined)[]
}

/**
 * Steps whose write reads `inTransaction` as its own transaction would, merges
 * the drafts on it, and reports the row change (none, as a nested write scope
 * reports).
 */
const inTransactionSteps = (input: {
  readonly early: StoredRow
  readonly inTransaction: StoredRow
  readonly reportsChanges: boolean
}): { readonly steps: RecordUpdateSteps<never, never>; readonly log: InTransactionRun } => {
  const log: InTransactionRun = { stored: [], drafts: [], signalledOld: [] }
  return {
    log,
    steps: {
      loadPausedNames: Effect.succeed(new Set<string>()),
      readRow: Effect.succeed(input.early),
      authorizeRules: () => Effect.undefined,
      readPreviousLinks: (row) => Effect.succeed(row),
      write: (fields, _judge, draftsOn) =>
        Effect.sync(() => {
          const stored = { ...fields, ...draftsOn?.(input.inTransaction) }
          log.stored.push(stored)
          log.drafts.push(draftsOn)
          const row = { ...input.inTransaction, ...stored }
          const changes: readonly CommittedRowChange[] = input.reportsChanges
            ? [
                {
                  tableName: 'articles',
                  event: 'update',
                  recordId: '7',
                  previous: input.inTransaction,
                  row,
                },
              ]
            : []
          const value = { ...row, id: '7', fields: row, createdAt: NOW, updatedAt: NOW }
          return { value: value as UpdatedRecord, changes, deliveryIds: [] }
        }),
      dispatchAutomations: () => Effect.void,
      deliverWebhooks: () => Effect.void,
      signalAiCompute: (_record, old) => Effect.sync(() => void log.signalledOld.push(old)),
      removeLetGo: () => Effect.void,
    },
  }
}

const runArticle = (fields: StoredRow, isSqlite: boolean, steps: RecordUpdateSteps<never, never>) =>
  Effect.runPromise(
    orchestrateRecordUpdate(
      { app: articlesApp, tableName: 'articles', fields, isSqlite, userId: 'u1', nowIso: NOW },
      steps
    )
  )

describe('orchestrateRecordUpdate judges the AI fields on the row its transaction read', () => {
  // Early read: the body before a second editor saved it. In the transaction:
  // that editor's body, and the refinement it led to, already written back.
  const early = { id: 7, body: 'Draft notes', summary: 'Draft notes' }
  const inTransaction = { id: 7, body: 'Final notes', summary: 'A refined summary' }

  test('SQLite: a save of the body as it already stands re-drafts nothing over the refined value', async () => {
    const { steps, log } = inTransactionSteps({ early, inTransaction, reportsChanges: true })

    await runArticle({ body: 'Final notes' }, true, steps)

    expect(log.drafts[0]).toBeDefined()
    expect(log.stored).toEqual([{ body: 'Final notes' }])
    // The signal reads the same row: the sources did not move, the summary stays refined.
    expect(log.signalledOld).toEqual([inTransaction])
  })

  test('SQLite: a body this save changes is drafted from the row the transaction read', async () => {
    const { steps, log } = inTransactionSteps({ early, inTransaction, reportsChanges: true })

    await runArticle({ body: 'Final notes, revised' }, true, steps)

    expect(log.stored).toEqual([{ body: 'Final notes, revised', summary: 'Final notes, revised' }])
    expect(log.signalledOld).toEqual([inTransaction])
  })

  test('SQLite: a save sending back the body it first read re-drafts, and the signal sees the source move', async () => {
    const { steps, log } = inTransactionSteps({ early, inTransaction, reportsChanges: true })

    await runArticle({ body: 'Draft notes' }, true, steps)

    // Drafted against the transaction's body, which this save changes back: a new draft...
    expect(log.stored).toEqual([{ body: 'Draft notes', summary: 'Draft notes' }])
    // ...and the signal judges the same row, so the draft is refined, never left under `refined`.
    expect(log.signalledOld).toEqual([inTransaction])
  })

  test('SQLite: the summary sent back as it stands in the transaction is not an override', async () => {
    const { steps, log } = inTransactionSteps({ early, inTransaction, reportsChanges: true })

    await runArticle({ summary: 'A refined summary' }, true, steps)

    expect(log.stored).toEqual([{ summary: 'A refined summary' }])
    expect(log.signalledOld[0]?.['summary']).toBe('A refined summary')
  })

  test('PostgreSQL: no drafts are handed to the write, the trigger computes them; the signal reads the transaction row', async () => {
    const { steps, log } = inTransactionSteps({ early, inTransaction, reportsChanges: true })

    await runArticle({ summary: 'A refined summary' }, false, steps)

    expect(log.drafts).toEqual([undefined])
    expect(log.signalledOld).toEqual([inTransaction])
  })

  test('a write that reports no row change is judged on the early read', async () => {
    const { steps, log } = inTransactionSteps({ early, inTransaction, reportsChanges: false })

    await runArticle({ body: 'Final notes' }, false, steps)

    expect(log.signalledOld).toEqual([early])
  })
})
