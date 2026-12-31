/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AiService } from '@/application/ports/services/ai-service'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import { resumePendingRefinements } from './resume-refinements'
import type { App } from '@/domain/models/app'

const app = {
  name: 'newsroom',
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'], computeOn: 'both' },
        { id: 3, name: 'teaser', type: 'ai-summary', sourceFields: ['body'], computeOn: 'manual' },
      ],
    },
  ],
} as unknown as App

interface Mark {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string
  readonly fieldName: string
}

const markOf = (recordId: string, fieldName = 'summary'): Mark => ({
  appId: 'newsroom',
  tableName: 'articles',
  recordId,
  fieldName,
})

/**
 * A status table and a records table held in memory, with the store the
 * resume reads them through. `listPending` lists only `pending` rows, as the
 * SQL does.
 */
const memoryStore = (
  marks: readonly (Mark & { readonly status: string })[],
  presence: Readonly<Record<string, 'live' | 'deleted' | 'gone'>> = {}
) => {
  const keyOf = (key: Mark) => `${key.recordId}:${key.fieldName}`
  const statuses = new Map(marks.map((mark) => [keyOf(mark), mark.status]))
  const keys = new Map(marks.map((mark) => [keyOf(mark), mark as Mark]))
  const pages: number[] = []
  const sent: string[] = []
  const store = {
    listPending: (_appId: string, after: Mark | undefined, limit: number) =>
      Effect.sync(() => {
        const page = [...keys.values()]
          .filter((key) => statuses.get(keyOf(key)) === 'pending')
          .filter((key) => after === undefined || keyOf(key) > keyOf(after))
          .sort((a, b) => keyOf(a).localeCompare(keyOf(b)))
          .slice(0, limit)
        pages.push(page.length)
        return page
      }),
    readStatus: (key: Mark) =>
      Effect.succeed({ status: statuses.get(keyOf(key)) ?? 'pending', attempt: 1 }),
    readRecordPresence: (_table: string, recordId: string) =>
      Effect.succeed(presence[recordId] ?? 'live'),
    deleteStatus: (key: Mark) =>
      Effect.sync(() => {
        statuses.delete(keyOf(key))
        keys.delete(keyOf(key))
      }),
    readSnapshot: () =>
      Effect.succeed({
        sources: { body: 'Harbour report' },
        sourceValues: { body: 'Harbour report' },
        value: 'Harbour report',
        valueText: 'Harbour report',
      }),
    upsertStatus: (key: Mark, status: string) =>
      Effect.sync(() => void statuses.set(keyOf(key), status)),
    writeBack: (params: Mark) =>
      Effect.sync(() => {
        statuses.set(keyOf(params), 'refined')
        return true
      }),
    inTurn: <A, E, R>(_key: unknown, run: Effect.Effect<A, E, R>) => run,
    hasSuccessor: () => Effect.succeed(false),
  }
  return { statuses, pages, sent, store }
}

/** `count` pending marks on `articles`, every record live. */
const pendingStore = (count: number) =>
  memoryStore(
    Array.from({ length: count }, (_, index) => ({
      ...markOf(String(index + 1).padStart(4, '0')),
      status: 'pending',
    }))
  )

/** A pacing that never holds a call back. */
const unpaced = RefinementPacing.of({ pace: (_appId, _env, call) => call })

/** The provider calls the resume made. */
const calls: string[] = []

const resume = (store: unknown, configured = true) =>
  Effect.runPromise(
    resumePendingRefinements(app).pipe(
      Effect.provideService(AiComputeStatusRepository, store as never),
      Effect.provideService(AiService, {
        isConfigured: () => configured,
        chat: (request: { readonly messages: readonly { readonly content: string }[] }) =>
          Effect.sync(() => {
            calls.push(request.messages.map((message) => message.content).join('\n'))
            return { content: 'AI refined.' }
          }),
      } as never),
      Effect.provideService(ProcessEnv, {}),
      Effect.provideService(RefinementPacing, unpaced)
    )
  )

describe('resuming the refinements a stopped server left owed', () => {
  test('every pending mark is refined from its record, a page of 200 at a time', async () => {
    const { statuses, pages, store } = pendingStore(450)
    expect(await resume(store)).toBe(450)
    expect(pages).toEqual([200, 200, 50])
    expect([...statuses.values()].every((status) => status === 'refined')).toBe(true)
  })

  test('with no provider configured nothing is read', async () => {
    const { pages, store } = pendingStore(3)
    expect(await resume(store, false)).toBe(0)
    expect(pages).toEqual([])
  })
})

describe('a mark the server cannot honour is settled, never resumed blindly', () => {
  test('a field now manual is settled skipped, with no provider call', async () => {
    calls.length = 0
    const { statuses, store } = memoryStore([{ ...markOf('1', 'teaser'), status: 'pending' }])
    expect(await resume(store)).toBe(0)
    expect(statuses.get('1:teaser')).toBe('skipped')
    expect(calls).toEqual([])
  })

  test('a record in the trash is not sent and keeps its mark; a record gone loses it', async () => {
    calls.length = 0
    const { statuses, store } = memoryStore(
      [
        { ...markOf('2'), status: 'pending' },
        { ...markOf('999'), status: 'pending' },
      ],
      { '2': 'deleted', '999': 'gone' }
    )
    expect(await resume(store)).toBe(0)
    expect(statuses.get('2:summary')).toBe('pending')
    expect(statuses.has('999:summary')).toBe(false)
    expect(calls).toEqual([])
  })

  test('a field the config no longer declares loses its mark', async () => {
    const { statuses, store } = memoryStore([{ ...markOf('3', 'gone_field'), status: 'pending' }])
    expect(await resume(store)).toBe(0)
    expect(statuses.has('3:gone_field')).toBe(false)
  })

  test('a field a person wrote, settled skipped by her write, is never sent', async () => {
    calls.length = 0
    const { statuses, store } = memoryStore([{ ...markOf('4'), status: 'skipped' }])
    expect(await resume(store)).toBe(0)
    expect(statuses.get('4:summary')).toBe('skipped')
    expect(calls).toEqual([])
  })
})
