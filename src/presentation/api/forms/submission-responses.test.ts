/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { Hono } from 'hono'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { authorizeBusinessRules } from '@/application/use-cases/tables/permissions/business-rule-gate'
import { AccountGoneError } from '@/domain/errors/account-gone-error'
import { DatabaseError } from '@/domain/errors/database-error'
import { RecordEventDepthLimitError } from '@/domain/errors/record-event-depth-limit-error'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { respondSubmissionFailure } from './submission-responses'
import type { App } from '@/domain/models/app'

const LINES = 'A validated invoice needs at least one line.'

/** Invoices whose line count only admins read, validated only once they hold a line. */
const app = {
  name: 'billing',
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'status', type: 'single-select', options: ['draft', 'validated'] },
        { id: 2, name: 'line_count', type: 'single-line-text' },
      ],
      permissions: {
        read: 'authenticated',
        update: 'authenticated',
        fields: [{ field: 'line_count', read: ['admin'] }],
      },
      rules: [
        {
          name: 'validated-needs-lines',
          kind: 'validate',
          if: { field: 'status', operator: 'eq', value: 'validated' },
          require: { field: 'line_count', operator: 'neq', value: '0' },
          message: LINES,
        },
      ],
    },
  ],
} as unknown as App

/** The gate's refusal of validating an invoice with no line, for a writer of `role`. */
const refusalFor = async (role: string): Promise<unknown> => {
  const exit = await Effect.runPromiseExit(
    authorizeBusinessRules({
      app,
      tableName: 'invoices',
      userId: 'u1',
      userRole: role,
      writes: [
        {
          op: 'update',
          existing: { status: 'draft', line_count: '0' },
          change: { status: 'validated' },
        },
      ],
    }).pipe(
      // No rule here reads another record, so the gate never reaches storage.
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )
  if (Exit.isSuccess(exit)) return undefined
  const failure = exit.cause.reasons.find((reason) => reason._tag === 'Fail')
  return failure?._tag === 'Fail' ? failure.error : exit.cause
}

/** The hosted form's JSON answer to a failure. */
const formAnswer = async (failure: unknown, isJsonClient = true) => {
  const server = new Hono().post('/', (c) => respondSubmissionFailure(c, isJsonClient, failure))
  const response = await server.request('/', { method: 'POST' })
  return { status: response.status, text: await response.text() }
}

describe('respondSubmissionFailure: a business rule refusal', () => {
  test('names no field its writer may not read', async () => {
    const { status, text } = await formAnswer(await refusalFor('member'))
    expect(status).toBe(400)
    expect(JSON.parse(text)).toEqual({
      error: 'validation_failed',
      message: LINES,
      fieldErrors: [],
    })
    expect(text).not.toContain('line_count')
  })

  test('names the field to a writer who reads it', async () => {
    const { status, text } = await formAnswer(await refusalFor('admin'))
    expect(status).toBe(400)
    expect(JSON.parse(text).fieldErrors).toEqual([{ name: 'line_count', message: LINES }])
  })
})

describe('respondSubmissionFailure: a write refused at the record-event depth limit', () => {
  const LOOP =
    "Stopped a record-event loop: this create in 'signups' would start its record automations 5 automation writes deep, past the depth limit of 4."

  test('is a 409 record_event_depth_limit naming the limit', async () => {
    const { status, text } = await formAnswer(new RecordEventDepthLimitError(LOOP))
    expect(status).toBe(409)
    expect(JSON.parse(text)).toEqual({ error: 'record_event_depth_limit', message: LOOP })
  })

  test('is the error page with status 409 for a native post', async () => {
    const { status, text } = await formAnswer(new RecordEventDepthLimitError(LOOP), false)
    expect(status).toBe(409)
    expect(text).toContain('409')
  })

  test('leaves every other refusal on its own status', async () => {
    const { status, text } = await formAnswer(new Error(LOOP))
    expect(status).toBe(422)
    expect(JSON.parse(text).error).toBe('submission_invalid')
  })
})

describe('respondSubmissionFailure: the respondent has no account any more', () => {
  const GONE = 'This account no longer exists. Nothing was saved.'
  const failure = new DatabaseError('Failed to store the submission', new AccountGoneError())

  test('answers the 401 every write answers', async () => {
    const { status, text } = await formAnswer(failure)
    expect(status).toBe(401)
    expect(JSON.parse(text)).toMatchObject({ code: 'UNAUTHORIZED', message: GONE })
  })

  test('says it on the error page of a native post', async () => {
    const { status, text } = await formAnswer(failure, false)
    expect(status).toBe(401)
    expect(text).toContain(GONE)
  })
})

describe('respondSubmissionFailure: a failure no branch names', () => {
  const LEAK = 'connect ECONNREFUSED 10.0.0.5:9000'
  const GENERIC = 'The submission could not be stored.'

  test('answers the generic sentence and none of the error text to a JSON client', async () => {
    const { status, text } = await formAnswer(new Error(LEAK))
    expect(status).toBe(422)
    expect(JSON.parse(text)).toEqual({ error: 'submission_invalid', message: GENERIC })
    expect(text).not.toContain('ECONNREFUSED')
    expect(text).not.toContain('10.0.0.5')
  })

  test('answers the same sentence on the error page of a native post', async () => {
    const { status, text } = await formAnswer(new Error(LEAK), false)
    expect(status).toBe(422)
    expect(text).toContain(GENERIC)
    expect(text).not.toContain('ECONNREFUSED')
    expect(text).not.toContain('10.0.0.5')
  })
})
