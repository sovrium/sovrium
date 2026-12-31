/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AiComputeStatusRepository,
  type AiComputeFieldStatus,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import {
  AI_PROVIDER_NOT_CONFIGURED_MESSAGE,
  AiService,
} from '@/application/ports/services/ai-service'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { buildAiComputeProjections } from './status-projection'
import type { App } from '@/domain/models/app'

const app = {
  name: 'test',
  tables: [
    {
      name: 'tickets',
      fields: [
        { name: 'body', type: 'long-text' },
        { name: 'summary', type: 'ai-summary' },
        { name: 'triage', type: 'ai-categorize' },
      ],
      permissions: { fields: [{ field: 'triage', read: ['admin', 'support'] }] },
    },
  ],
} as unknown as App

type RecordStatuses = Readonly<Record<string, AiComputeFieldStatus>>

const statuses: ReadonlyMap<string, RecordStatuses> = new Map<string, RecordStatuses>([
  [
    '1',
    {
      summary: { status: 'refined', attempt: 1 },
      triage: { status: 'failed', attempt: 3, error: 'provider said: quota exceeded' },
    },
  ],
  ['2', { triage: { status: 'failed', attempt: 1, error: 'boom' } }],
])

const unused = () => Effect.die('not used by the projection')

const storeOver = (stored: ReadonlyMap<string, RecordStatuses>) => ({
  readStatusesForRecords: () => Effect.succeed(stored),
  readStatusesWithValues: () => Effect.succeed({ statuses: stored, values: new Map() }),
  readStatus: unused,
  upsertStatus: unused,
  upsertProposal: unused,
  readLiveRecordIds: unused,
  countProposals: unused,
  dismissProposals: unused,
  readFieldValue: unused,
  writeBack: unused,
  readSnapshot: unused,
  listPending: unused,
  readRecordPresence: unused,
  deleteStatus: unused,
  inTurn: unused,
  hasSuccessor: unused,
  refinesWritesInProcess: unused(),
})

/** An AI provider that is configured or not; the projection asks nothing else of it. */
const providerConfigured = (configured: boolean) =>
  Effect.provideService(AiService, { isConfigured: () => configured } as never)

const project = (role: string) =>
  Effect.runPromise(
    buildAiComputeProjections(app, 'tickets', ['1', '2'], { role, groups: [] }).pipe(
      Effect.provideService(AiComputeStatusRepository, storeOver(statuses)),
      providerConfigured(true)
    )
  )

describe('buildAiComputeProjections', () => {
  test('a reader allowed every field sees every status, error text included', async () => {
    const projections = await project('support')
    expect(projections.get('1')).toEqual({
      summary: { status: 'refined' },
      triage: { status: 'failed', error: 'provider said: quota exceeded' },
    })
    expect(projections.get('2')).toEqual({ triage: { status: 'failed', error: 'boom' } })
  })

  test('a reader who cannot read a field sees neither its status nor its error', async () => {
    const projections = await project('member')
    expect(projections.get('1')).toEqual({ summary: { status: 'refined' } })
    // Its only status was on the unreadable field, so the record carries no block.
    expect(projections.has('2')).toBe(false)
  })
})

describe('with no AI provider configured', () => {
  const marked: ReadonlyMap<string, RecordStatuses> = new Map<string, RecordStatuses>([
    [
      '1',
      {
        summary: { status: 'pending', attempt: 2 },
        triage: { status: 'refined', attempt: 1 },
      },
    ],
  ])
  const projectWith = (configured: boolean) =>
    Effect.runPromise(
      buildAiComputeProjections(app, 'tickets', ['1'], { role: 'support', groups: [] }).pipe(
        Effect.provideService(AiComputeStatusRepository, storeOver(marked)),
        providerConfigured(configured)
      )
    )

  test('a pending field reads failed, naming the missing provider; other statuses read as stored', async () => {
    expect((await projectWith(false)).get('1')).toEqual({
      summary: { status: 'failed', error: AI_PROVIDER_NOT_CONFIGURED_MESSAGE },
      triage: { status: 'refined' },
    })
    // The stored statuses are left alone: the resume finds the mark once a provider is set.
    expect(marked.get('1')?.summary).toEqual({ status: 'pending', attempt: 2 })
  })

  test('with a provider configured a pending field reads pending', async () => {
    expect((await projectWith(true)).get('1')).toEqual({
      summary: { status: 'pending' },
      triage: { status: 'refined' },
    })
  })
})

describe('a reviewed field’s waiting proposal', () => {
  const reviewedApp = {
    name: 'test',
    tables: [
      {
        name: 'tickets',
        fields: [
          { name: 'body', type: 'long-text' },
          { name: 'summary', type: 'ai-summary', sourceFields: ['body'], review: true },
        ],
      },
    ],
  } as unknown as App
  const proposed: ReadonlyMap<string, RecordStatuses> = new Map<string, RecordStatuses>([
    ['1', { summary: { status: 'proposed', attempt: 1, proposal: 'The quay reopens.' } }],
  ])
  const admin = {
    role: 'admin',
    groups: [],
    adminEquivalent: true,
    session: { userId: 'user-ada' },
  }
  const projectFor = (
    options: {
      readonly withProposals?: boolean
      readonly session?: { readonly userId: string } | undefined
    } = {}
  ) =>
    Effect.runPromise(
      buildAiComputeProjections(reviewedApp, 'tickets', ['1'], { ...admin, ...options }).pipe(
        Effect.provideService(AiComputeStatusRepository, storeOver(proposed)),
        providerConfigured(true)
      )
    )

  test('a reader that does not ask for the text (a table tool, an automation step) gets the status only', async () => {
    expect((await projectFor()).get('1')).toEqual({ summary: { status: 'proposed' } })
  })

  test('the records API’s reads ask for it, and a reader of every source gets it', async () => {
    expect((await projectFor({ withProposals: true })).get('1')).toEqual({
      summary: { status: 'proposed', proposal: 'The quay reopens.' },
    })
  })

  test('a reader who is not signed in never gets it, even when the read asks', async () => {
    const guest = await projectFor({ withProposals: true, session: { userId: GUEST_USER_ID } })
    expect(guest.get('1')).toEqual({ summary: { status: 'proposed' } })
    const none = await projectFor({ withProposals: true, session: undefined })
    expect(none.get('1')).toEqual({ summary: { status: 'proposed' } })
  })
})
