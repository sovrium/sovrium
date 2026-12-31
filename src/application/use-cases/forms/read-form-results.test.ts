/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { FormResultsCache } from '@/application/ports/services/form-results-cache'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { makeFormResultsStore } from '@/infrastructure/forms/form-results-cache-live'
import { readFormResults } from './read-form-results'
import type { App } from '@/domain/models/app'
import type { Form, FormResults } from '@/domain/models/app/forms'

const results = {
  audience: 'all',
  minAnswers: 1,
  questions: [{ name: 'comments' }],
} as unknown as FormResults

const form = {
  name: 'workshop-feedback',
  submitTo: { table: 'feedback' },
  fields: [{ kind: 'standalone', name: 'comments', inputType: 'long-text' }],
  results,
} as unknown as Form

const app = { name: 'studio', tables: [], forms: [form] } as unknown as App

/** A ledger whose answers the test changes, counting the answers it hands out. */
const ledger = () => {
  const state = { rows: [{ comments: 'clay and kiln' }, { comments: 'clay again' }], read: 0 }
  const repo = {
    readAcceptedAnswersStamp: () =>
      Effect.sync(() => ({ count: state.rows.length, stamp: `${state.rows.length}` })),
    listAcceptedAnswers: () =>
      Effect.sync(() => {
        state.read += state.rows.length
        return state.rows
      }),
  }
  return { state, repo }
}

describe('readFormResults', () => {
  test('computes a summary once while the answers are unchanged, and again once they change', async () => {
    const { state, repo } = ledger()
    const store = makeFormResultsStore()
    const read = () =>
      Effect.runPromise(
        readFormResults({ app, form, results, language: 'en' }).pipe(
          withinReach(NEUTRAL_REACH),
          Effect.provideService(FormSubmissionRepository, repo as never),
          Effect.provideService(FormResultsCache, store)
        )
      )
    const first = await read()
    expect(state.read).toBe(2)
    expect(await read()).toBe(first)
    expect(state.read).toBe(2)
    state.rows = [...state.rows, { comments: 'clay at last' }]
    const third = await read()
    expect(state.read).toBe(5)
    expect(third.kind === 'summary' && third.questions[0]?.total).toBe(3)
  })
})
