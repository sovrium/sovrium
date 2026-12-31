/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { autosaveFormDraftProgram, forgetAutosavedDraftProgram } from './autosave-form-draft'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * An autosaved draft must go with its account (S5): the account export selects
 * the ledger by `submitter_user_id`, and account erasure hard-deletes by it,
 * whatever the row's status. These tests pin that the draft is written under
 * that column, as a `draft`, with no address and no token that would let it
 * outlive the account or reach anyone else.
 */
const form = {
  id: 5,
  name: 'member-onboarding',
  submitTo: { table: 'members' },
  access: { require: 'authenticated' },
  saveAndResume: { enabled: true, autosave: true },
  fields: [
    { kind: 'table-field', column: 'full_name' },
    { kind: 'table-field', column: 'company' },
  ],
} as unknown as Form

const app = {
  name: 'members',
  tables: [
    {
      id: 2,
      name: 'members',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'company', type: 'single-line-text' },
      ],
    },
  ],
  forms: [form],
} as unknown as App

/** A ledger that records what the program asks of it. */
const recordingLedger = () => {
  const calls: { readonly method: string; readonly input: unknown }[] = []
  const repo = {
    deleteAutosavedDrafts: (input: unknown) =>
      Effect.sync(() => {
        calls.push({ method: 'deleteAutosavedDrafts', input })
      }),
    replaceAutosavedDraft: (input: unknown) =>
      Effect.sync(() => {
        calls.push({ method: 'replaceAutosavedDraft', input })
      }),
  }
  return { calls, repo }
}

describe('autosaveFormDraftProgram', () => {
  test('keeps the answers as a draft under the account, with no address and no token', async () => {
    const { calls, repo } = recordingLedger()
    await Effect.runPromise(
      autosaveFormDraftProgram({
        app,
        form,
        submitterUserId: 'user-amara',
        answers: { full_name: 'Amara Diallo', company: 'Studio Exemple', stray: 'x' },
      }).pipe(
        withinReach(NEUTRAL_REACH),
        Effect.provideService(FormSubmissionRepository, repo as never)
      )
    )
    // One call: the repository replaces the draft (status `draft`) in one transaction.
    expect(calls.map((call) => call.method)).toEqual(['replaceAutosavedDraft'])
    const created = calls[0]?.input as Readonly<Record<string, unknown>>
    expect(created['formName']).toBe('member-onboarding')
    expect(created['submitterUserId']).toBe('user-amara')
    expect(created['guestEmail']).toBeUndefined()
    expect(created['accessTokenHash']).toBeUndefined()
    expect(created['data']).toEqual({ full_name: 'Amara Diallo', company: 'Studio Exemple' })
  })

  test("folds a matrix's rows and keeps a set ranking, as a mailed draft does", async () => {
    const shaped = {
      ...form,
      fields: [
        ...form.fields,
        {
          kind: 'standalone',
          name: 'last_visit',
          inputType: 'matrix',
          matrix: {
            rows: [{ value: 'speed' }, { value: 'staff' }],
            columns: [{ value: 'poor' }, { value: 'good' }],
          },
        },
        {
          kind: 'standalone',
          name: 'top',
          inputType: 'ranking',
          options: [{ value: 'price' }, { value: 'quality' }],
        },
      ],
    } as unknown as Form
    const { calls, repo } = recordingLedger()
    await Effect.runPromise(
      autosaveFormDraftProgram({
        app: { ...app, forms: [shaped] } as unknown as App,
        form: shaped,
        submitterUserId: 'user-amara',
        answers: {
          full_name: 'Amara Diallo',
          'last_visit[speed]': 'good',
          'last_visit[staff]': 'poor',
          top: ['quality', 'price'],
          'top[set]': 'yes',
        },
      }).pipe(
        withinReach(NEUTRAL_REACH),
        Effect.provideService(FormSubmissionRepository, repo as never)
      )
    )
    const created = calls[0]?.input as Readonly<Record<string, unknown>>
    expect(created['data']).toEqual({
      full_name: 'Amara Diallo',
      last_visit: { speed: 'good', staff: 'poor' },
      top: ['quality', 'price'],
    })
  })

  test('submitting consumes the account’s draft', async () => {
    const { calls, repo } = recordingLedger()
    await Effect.runPromise(
      forgetAutosavedDraftProgram({ form, submitterUserId: 'user-amara' }).pipe(
        withinReach(NEUTRAL_REACH),
        Effect.provideService(FormSubmissionRepository, repo as never)
      )
    )
    expect(calls).toEqual([
      {
        method: 'deleteAutosavedDrafts',
        input: { formName: 'member-onboarding', submitterUserId: 'user-amara' },
      },
    ])
  })
})
