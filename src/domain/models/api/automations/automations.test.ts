/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  runStatusSchema,
  stepResultSchema,
  runSchema,
  triggerAcceptedResponseSchema,
  webhookAcceptedResponseSchema,
  triggerResponseSchema,
  webhookDeduplicatedResponseSchema,
  webhookDefaultResponseSchema,
  webhookHeldResponseSchema,
  webhookImmediateResponseSchema,
  publicRunStatusSchema,
  automationApprovalSchema,
  listAutomationApprovalsQuerySchema,
  listAutomationApprovalsResponseSchema,
  deployMissingEnvRefusalSchema,
  deployRequestSchema,
  deployResponseSchema,
  deploymentRecordFieldsSchema,
  deploymentStatusValues,
  formActionRequestSchema,
  reportedDeploymentStatusSchema,
} from './automations'
import { runDetailSchema } from './runs'

const nested = (name: string, status: 'completed' | 'failed', error: string | null) => ({
  name,
  type: 'record',
  status,
  startedAt: '2026-10-07T09:00:00Z',
  completedAt: '2026-10-07T09:00:01Z',
  durationMs: 12,
  output: status === 'completed' ? { record: { id: '7' } } : null,
  error,
})

describe('Automation API Schemas', () => {
  test('runStatusSchema accepts valid statuses', () => {
    expect(decodeOrThrow(runStatusSchema)('pending')).toBe('pending')
    expect(decodeOrThrow(runStatusSchema)('running')).toBe('running')
    expect(decodeOrThrow(runStatusSchema)('completed')).toBe('completed')
    expect(decodeOrThrow(runStatusSchema)('failed')).toBe('failed')
  })

  test('runStatusSchema accepts the statuses the engine writes while a run waits', () => {
    // A queued or approval-waiting run is listed like any other: an enum that
    // left them out would fail to encode the whole runs page.
    expect(decodeOrThrow(runStatusSchema)('queued')).toBe('queued')
    expect(decodeOrThrow(runStatusSchema)('waiting-approval')).toBe('waiting-approval')
  })

  test('runStatusSchema accepts the status the engine writes when an approval is rejected', () => {
    expect(decodeOrThrow(runStatusSchema)('rejected')).toBe('rejected')
  })

  test('runStatusSchema rejects invalid status', () => {
    expect(() => decodeOrThrow(runStatusSchema)('unknown')).toThrow()
  })

  test('stepResultSchema accepts valid step', () => {
    const input = {
      name: 'fetchData',
      type: 'http',
      status: 'completed',
      startedAt: '2025-01-01T00:00:00Z',
      completedAt: '2025-01-01T00:00:01Z',
      durationMs: 1000,
      output: { statusCode: 200 },
      error: null,
    }
    const result = decodeOrThrow(stepResultSchema)(input)
    expect(result.name).toBe('fetchData')
  })

  test('runSchema accepts valid run', () => {
    const input = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      automationName: 'my-automation',
      status: 'completed',
      triggerType: 'webhook',
      triggerName: 'webhook',
      triggerData: null,
      startedAt: '2025-01-01T00:00:00Z',
      completedAt: '2025-01-01T00:00:05Z',
      durationMs: 5000,
      attempt: 1,
      error: null,
    }
    const result = decodeOrThrow(runSchema)(input)
    expect(result.automationName).toBe('my-automation')
  })

  // triggerResponseSchema surfaces what the steps made as `output`; the
  // per-action detail is at `GET /api/automations/runs/:id`
  // (runDetailSchema.steps).
  test('triggerResponseSchema accepts live route shape (success + id + output)', () => {
    const input = {
      success: true as const,
      id: '550e8400-e29b-41d4-a716-446655440000',
      status: 'completed' as const,
      output: { value: 42 },
    }
    const result = decodeOrThrow(triggerResponseSchema)(input)
    expect(result.id).toBe('550e8400-e29b-41d4-a716-446655440000')
    expect(result.status).toBe('completed')
    expect(result.output).toEqual({ value: 42 })
    expect(result.error).toBeUndefined()
  })

  test('triggerResponseSchema accepts response without output (no action produced any)', () => {
    const input = {
      success: true as const,
      id: '550e8400-e29b-41d4-a716-446655440000',
      status: 'completed' as const,
    }
    const result = decodeOrThrow(triggerResponseSchema)(input)
    expect(result.output).toBeUndefined()
  })

  test('triggerResponseSchema accepts failed status with redacted error', () => {
    const input = {
      success: true as const,
      id: '550e8400-e29b-41d4-a716-446655440001',
      status: 'failed' as const,
      error: 'connection my-oauth is not authorized',
    }
    const result = decodeOrThrow(triggerResponseSchema)(input)
    expect(result.status).toBe('failed')
    expect(result.error).toBe('connection my-oauth is not authorized')
  })

  test('triggerResponseSchema rejects an `accepted` status, which no trigger route answers', () => {
    const input = {
      success: true,
      id: '550e8400-e29b-41d4-a716-446655440000',
      status: 'accepted', // ← never emitted by the route
    }
    expect(() => decodeOrThrow(triggerResponseSchema)(input)).toThrow()
  })

  test('triggerResponseSchema drops an `actions` key: the runs detail API carries it', () => {
    const input = {
      success: true,
      id: '550e8400-e29b-41d4-a716-446655440000',
      status: 'completed',
      actions: { fetchData: { value: 42 } }, // ← not a key; the runs detail API has it
    }
    // Decoding ignores unknown keys by default; assert it is dropped, not preserved.
    const result = decodeOrThrow(triggerResponseSchema)(input)
    expect((result as Record<string, unknown>).actions).toBeUndefined()
  })

  test('triggerResponseSchema accepts every status the trigger routes answer with', () => {
    const statuses = [
      'completed',
      'completed-with-errors',
      'failed',
      'skipped',
      'cancelled',
      'waiting-approval',
    ] as const
    statuses.forEach((status) => {
      expect(decodeOrThrow(publicRunStatusSchema)(status)).toBe(status)
      const result = decodeOrThrow(triggerResponseSchema)({
        success: true,
        id: '550e8400-e29b-41d4-a716-446655440000',
        status,
      })
      expect(result.status).toBe(status)
    })
  })

  test('webhookDefaultResponseSchema is the run id and status, and nothing the run read', () => {
    const result = decodeOrThrow(webhookDefaultResponseSchema)({
      success: true,
      id: '550e8400-e29b-41d4-a716-446655440000',
      status: 'completed',
      output: { name: 'Bruno Keller' },
      error: 'duplicate value Bruno Keller',
    })
    expect(Object.keys(result).sort()).toEqual(['id', 'status'])
    expect(result).toEqual({ id: '550e8400-e29b-41d4-a716-446655440000', status: 'completed' })
  })

  test('webhookDeduplicatedResponseSchema names no run', () => {
    const body = { success: true, deduplicated: true } as const
    expect(decodeOrThrow(webhookDeduplicatedResponseSchema)(body)).toEqual(body)
    expect(() =>
      decodeOrThrow(webhookDeduplicatedResponseSchema)({ success: true, deduplicated: false })
    ).toThrow()
  })

  test('webhookDefaultResponseSchema refuses a status the routes never answer with', () => {
    expect(() =>
      decodeOrThrow(webhookDefaultResponseSchema)({
        id: '550e8400-e29b-41d4-a716-446655440000',
        status: 'accepted',
      })
    ).toThrow()
  })

  test('triggerResponseSchema keeps an output that is not an object, under a text id', () => {
    for (const output of ['sent', 3, ['a', 'b'], null]) {
      const body = { success: true, id: 'run-not-a-uuid', status: 'completed', output }
      expect(JSON.stringify(decodeOrThrow(triggerResponseSchema)(body))).toBe(JSON.stringify(body))
    }
  })

  test('triggerResponseSchema drops a `runId` key: `id` is the only identifier', () => {
    const input = {
      success: true,
      id: '550e8400-e29b-41d4-a716-446655440000',
      runId: '550e8400-e29b-41d4-a716-446655440000', // ← not a key; `id` is the only identifier
      status: 'completed',
    }
    // Decoding ignores unknown keys by default; assert the alias is dropped, not preserved.
    const result = decodeOrThrow(triggerResponseSchema)(input)
    expect((result as Record<string, unknown>).runId).toBeUndefined()
  })

  test('a step declares the entries its code action logged, and refuses an unknown level', () => {
    const step = {
      name: 'decideReminder',
      type: 'code',
      status: 'completed',
      startedAt: '2026-09-24T10:00:00Z',
      completedAt: '2026-09-24T10:00:01Z',
      durationMs: 1000,
      output: { sent: false },
      error: null,
      logs: [
        { level: 'info', message: 'checking invoice INV-0412' },
        { level: 'warn', message: '12 days overdue' },
      ],
    }
    expect(decodeOrThrow(stepResultSchema)(step).logs as unknown).toEqual(step.logs)
    expect(decodeOrThrow(stepResultSchema)({ ...step, logs: undefined }).logs).toBeUndefined()
    expect(() =>
      decodeOrThrow(stepResultSchema)({ ...step, logs: [{ level: 'trace', message: 'x' }] })
    ).toThrow()
  })

  test('stepResultSchema carries the steps run inside a path and inside a loop, at any depth', () => {
    const step = {
      ...nested('routeMessage', 'failed', 'Failed to create record in messages'),
      type: 'path',
      paths: [
        {
          name: 'known-participant',
          steps: [
            nested('findChat', 'completed', null),
            {
              ...nested('fileEach', 'failed', 'Failed to create record in messages'),
              type: 'loop',
              iterations: [
                {
                  index: 0,
                  steps: [nested('fileMessage', 'failed', 'Failed to create record in messages')],
                },
              ],
            },
          ],
        },
      ],
    }
    const decoded = decodeOrThrow(stepResultSchema)(step)
    expect(decoded.paths?.[0]?.steps.map((s) => s.name)).toEqual(['findChat', 'fileEach'])
    expect(decoded.paths?.[0]?.steps[1]?.iterations?.[0]?.steps[0]?.error).toBe(
      'Failed to create record in messages'
    )
    // A nested step is held to the same shape as a top-level one
    expect(() =>
      decodeOrThrow(stepResultSchema)({
        ...step,
        paths: [{ name: 'known-participant', steps: [{ name: 'findChat' }] }],
      })
    ).toThrow()
    // A step that ran nothing nested carries neither key
    expect(
      decodeOrThrow(stepResultSchema)(nested('plain', 'completed', null)).paths
    ).toBeUndefined()
  })

  test('runDetailSchema extends run with steps', () => {
    const input = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      automationName: 'test',
      status: 'completed',
      triggerType: 'cron',
      triggerName: 'cron',
      triggerData: null,
      startedAt: '2025-01-01T00:00:00Z',
      completedAt: '2025-01-01T00:00:01Z',
      durationMs: 1000,
      attempt: 1,
      error: null,
      attempts: [],
      steps: [
        {
          name: 'step1',
          type: 'code',
          status: 'completed',
          startedAt: '2025-01-01T00:00:00Z',
          completedAt: '2025-01-01T00:00:01Z',
          durationMs: 1000,
          output: 'done',
          error: null,
        },
      ],
    }
    const result = decodeOrThrow(runDetailSchema)(input)
    expect(result.steps).toHaveLength(1)
  })

  test('runDetailSchema keeps the attempt history of a retried step', () => {
    const attempts = [
      { attemptNumber: 1, timestamp: '2025-01-01T00:00:00Z', error: 'HTTP 503 upstream_error' },
      { attemptNumber: 2, timestamp: '2025-01-01T00:00:01Z' },
    ]
    const result = decodeOrThrow(runDetailSchema)({
      id: '550e8400-e29b-41d4-a716-446655440000',
      automationName: 'sync',
      status: 'completed',
      triggerType: 'manual',
      triggerName: 'manual',
      startedAt: '2025-01-01T00:00:00Z',
      completedAt: '2025-01-01T00:00:01Z',
      durationMs: 1000,
      attempt: 1,
      error: null,
      attempts,
      steps: [],
    })
    expect(result.attempts).toEqual(attempts)
  })

  describe('automation approvals', () => {
    const pendingRow = {
      approvalId: '7d3f1c2e-8a41-4b7e-9c55-0f2d6a1b9e10',
      runId: '550e8400-e29b-41d4-a716-446655440000',
      automationName: 'manager-sign-off',
      status: 'pending',
      message: 'Approve the claim Client dinner in Lyon for 184.50 EUR?',
      approvers: ['alice@expenses.test'],
      requestedAt: '2026-09-26T09:12:04Z',
      expiresAt: '2026-09-29T09:12:04Z',
      resolvedAt: null,
    }

    test('a pending row naming its approvers decodes', () => {
      const row = decodeOrThrow(automationApprovalSchema)(pendingRow)
      expect(row.approvers).toEqual(['alice@expenses.test'])
      expect(row.resolvedAt).toBeNull()
    })

    test('a request for all admins decodes with the literal', () => {
      const row = decodeOrThrow(automationApprovalSchema)({
        ...pendingRow,
        approvers: 'all-admins',
      })
      expect(row.approvers).toBe('all-admins')
    })

    test('a status outside pending, approved and rejected is refused', () => {
      expect(() =>
        decodeOrThrow(automationApprovalSchema)({ ...pendingRow, status: 'expired' })
      ).toThrow()
    })

    test('the list query accepts an absent status and each of the three statuses', () => {
      expect(decodeOrThrow(listAutomationApprovalsQuerySchema)({}).status).toBeUndefined()
      expect(decodeOrThrow(listAutomationApprovalsQuerySchema)({ status: 'approved' }).status).toBe(
        'approved'
      )
      expect(() => decodeOrThrow(listAutomationApprovalsQuerySchema)({ status: 'all' })).toThrow()
    })

    test('the list response wraps the rows under approvals', () => {
      const body = decodeOrThrow(listAutomationApprovalsResponseSchema)({ approvals: [pendingRow] })
      expect(body.approvals).toHaveLength(1)
    })

    test('a run detail without an approvalId still decodes, and one with it keeps it', () => {
      const detail = {
        id: '550e8400-e29b-41d4-a716-446655440000',
        automationName: 'manager-sign-off',
        status: 'waiting-approval',
        triggerType: 'webhook',
        triggerName: 'webhook',
        startedAt: '2026-09-26T09:12:04Z',
        completedAt: null,
        durationMs: null,
        attempt: 1,
        error: null,
        attempts: [],
        steps: [],
      }
      expect(decodeOrThrow(runDetailSchema)(detail).approvalId).toBeUndefined()
      expect(
        decodeOrThrow(runDetailSchema)({ ...detail, approvalId: pendingRow.approvalId }).approvalId
      ).toBe(pendingRow.approvalId)
    })
  })
})

describe('deploy contract', () => {
  const hash = 'a3f1c2'.padEnd(64, '0')
  const request = {
    app: 'atelier-crm',
    objectKey: '0c86afcc-93d1-464b-a936-2cae41919368-atelier-crm.tar.gz',
    sha256: hash,
    configHash: hash,
    engineVersion: '0.32.0',
    manifest: '{"format":"sovrium-bundle","formatVersion":1}\n',
  }

  test('a well-formed request decodes', () => {
    expect(decodeOrThrow(deployRequestSchema)(request)).toEqual(request)
  })

  test('a request with an uppercase hash, a scoped app name or no object key is refused', () => {
    expect(() =>
      decodeOrThrow(deployRequestSchema)({
        ...request,
        sha256: hash.toUpperCase().replace(/0/g, 'A'),
      })
    ).toThrow()
    expect(() => decodeOrThrow(deployRequestSchema)({ ...request, app: '@atelier/crm' })).toThrow()
    expect(() => decodeOrThrow(deployRequestSchema)({ ...request, objectKey: '' })).toThrow()
  })

  test('an app slug longer than 28 characters, or a request without the manifest text, is refused', () => {
    expect(
      decodeOrThrow(deployRequestSchema)({ ...request, app: 'atelier-ceramique-lyon-bours' }).app
    ).toHaveLength(28)
    expect(() =>
      decodeOrThrow(deployRequestSchema)({ ...request, app: 'atelier-ceramique-lyon-bourse' })
    ).toThrow()
    const { manifest: _manifest, ...withoutManifest } = request
    expect(() => decodeOrThrow(deployRequestSchema)(withoutManifest)).toThrow()
  })

  test('the response carries the deployment id, its status and whether it was replayed', () => {
    const body = decodeOrThrow(deployResponseSchema)({
      deploymentId: '1',
      status: 'queued',
      url: 'https://atelier-crm.cloud.sovrium.com',
      replayed: true,
    })
    expect(body.replayed).toBe(true)
    expect(() =>
      decodeOrThrow(deployResponseSchema)({
        deploymentId: '1',
        status: '',
        url: '',
        replayed: false,
      })
    ).toThrow()
  })

  test('a response says whether the app is on a machine, with an optional hint, and reads without it', () => {
    const answer = { deploymentId: '1', status: 'queued', url: '', replayed: false }
    expect(decodeOrThrow(deployResponseSchema)({ ...answer, placement: 'waiting' }).placement).toBe(
      'waiting'
    )
    expect(decodeOrThrow(deployResponseSchema)(answer).placement).toBeUndefined()
    const hinted = decodeOrThrow(deployResponseSchema)({
      ...answer,
      placement: 'placed',
      hint: 'The machine this app runs on has not reported for 2 minutes.',
    })
    expect(hinted.placement).toBe('placed')
    expect(hinted.hint).toContain('2 minutes')
    expect(() => decodeOrThrow(deployResponseSchema)({ ...answer, placement: 'pending' })).toThrow()
  })

  test('a missing-env refusal names every missing variable', () => {
    const refusal = decodeOrThrow(deployMissingEnvRefusalSchema)({
      error: 'missing-env',
      message: 'This app needs BREVO_API_KEY and has no value for it.',
      names: ['BREVO_API_KEY'],
    })
    expect(refusal.names).toEqual(['BREVO_API_KEY'])
    expect(() => decodeOrThrow(deployMissingEnvRefusalSchema)({ ...refusal, names: [] })).toThrow()
  })

  test('a response or a record keeps a status a newer cloud added, as written', () => {
    const answer = { deploymentId: '1', url: '', replayed: false }
    expect(decodeOrThrow(deployResponseSchema)({ ...answer, status: 'done' }).status).toBe('done')
    expect(decodeOrThrow(deploymentRecordFieldsSchema)({ status: 'paused' }).status).toBe('paused')
    expect(() => decodeOrThrow(deploymentRecordFieldsSchema)({ status: '' })).toThrow()
  })

  test('the statuses run queued to live in order, then the two other ends: failed and replaced', () => {
    expect(deploymentStatusValues).toEqual([
      'queued',
      'validating',
      'applying',
      'waking-up',
      'retrying',
      'live',
      'failed',
      'replaced',
    ])
  })

  test('a reported status keeps a status a newer cloud added, as written, and refuses an empty one', () => {
    expect(decodeOrThrow(reportedDeploymentStatusSchema)('retrying')).toBe('retrying')
    expect(decodeOrThrow(reportedDeploymentStatusSchema)('paused-for-review')).toBe(
      'paused-for-review'
    )
    expect(() => decodeOrThrow(reportedDeploymentStatusSchema)('')).toThrow()
  })

  test('the response says which attempt it is and how the previous one ended, both optional', () => {
    const retried = decodeOrThrow(deployResponseSchema)({
      deploymentId: '42',
      status: 'retrying',
      url: 'https://atelier-crm.cloud.sovrium.com',
      replayed: true,
      attempt: 2,
      previousAttempt: { status: 'failed', error: 'the node did not answer within 30 s' },
    })
    expect(retried.attempt).toBe(2)
    expect(retried.previousAttempt?.error).toBe('the node did not answer within 30 s')
    const first = decodeOrThrow(deployResponseSchema)({
      deploymentId: '41',
      status: 'queued',
      url: 'https://atelier-crm.cloud.sovrium.com',
      replayed: false,
    })
    expect(first.attempt).toBeUndefined()
    expect(first.previousAttempt).toBeUndefined()
    for (const attempt of [0, 1.5, -1]) {
      expect(() =>
        decodeOrThrow(deployResponseSchema)({
          deploymentId: '42',
          status: 'retrying',
          url: '',
          replayed: false,
          attempt,
        })
      ).toThrow()
    }
  })

  test('a deployment record carries its attempt and previous attempt under its column names, null when unset', () => {
    const record = decodeOrThrow(deploymentRecordFieldsSchema)({
      status: 'retrying',
      attempt: 2,
      previous_attempt: { status: 'failed', error: null },
    })
    expect(record.attempt).toBe(2)
    expect(record.previous_attempt?.status).toBe('failed')
    const unset = decodeOrThrow(deploymentRecordFieldsSchema)({
      status: 'replaced',
      attempt: null,
      previous_attempt: null,
    })
    expect(unset.attempt).toBeNull()
    expect(unset.previous_attempt).toBeNull()
    expect(
      decodeOrThrow(deploymentRecordFieldsSchema)({
        status: 'applying',
        previous_attempt: { status: 'paused-for-review' },
      }).previous_attempt?.status
    ).toBe('paused-for-review')
  })

  test('a deployment record decodes with url and report absent or null, and keeps the report', () => {
    expect(decodeOrThrow(deploymentRecordFieldsSchema)({ status: 'queued' }).url).toBeUndefined()
    expect(
      decodeOrThrow(deploymentRecordFieldsSchema)({ status: 'live', url: null, report: null }).url
    ).toBeNull()
    expect(
      decodeOrThrow(deploymentRecordFieldsSchema)({
        status: 'failed',
        report: 'pages[0].path: must start with /',
      }).report
    ).toBe('pages[0].path: must start with /')
  })
})

describe('form-action press reference', () => {
  test('accepts a press naming its record and control, beside unchanged inputData', () => {
    const body = decodeOrThrow(formActionRequestSchema)({
      inputData: { project: '12' },
      press: { table: 'projects', recordId: '12', control: 'projects:0:1' },
    })
    expect(body.press).toEqual({ table: 'projects', recordId: '12', control: 'projects:0:1' })
    expect(body.inputData).toEqual({ project: '12' })
  })

  test('accepts a press with no reference, as before', () => {
    expect(decodeOrThrow(formActionRequestSchema)({ inputData: { a: 1 } }).press).toBeUndefined()
  })

  test('refuses a reference missing its record id', () => {
    expect(() =>
      decodeOrThrow(formActionRequestSchema)({
        press: { table: 'projects', control: 'projects:0:1' },
      })
    ).toThrow()
  })
})

describe('triggerAcceptedResponseSchema', () => {
  test('accepts a run still waiting for its slot, and one already running', () => {
    expect(
      decodeOrThrow(triggerAcceptedResponseSchema)({ runId: 'r-41', status: 'queued' })
    ).toEqual({ runId: 'r-41', status: 'queued' })
    expect(
      decodeOrThrow(triggerAcceptedResponseSchema)({ runId: 'r-42', status: 'running' }).status
    ).toBe('running')
  })

  test('refuses a finished status, which belongs in the 200 answer', () => {
    expect(() =>
      decodeOrThrow(triggerAcceptedResponseSchema)({ runId: 'r-43', status: 'completed' })
    ).toThrow()
  })
})

describe('webhookImmediateResponseSchema', () => {
  test('carries the run under both keys, and refuses an answer naming it under one', () => {
    const body = { id: 'r-61', runId: 'r-61' }
    expect(decodeOrThrow(webhookImmediateResponseSchema)(body)).toEqual(body)
    expect(() => decodeOrThrow(webhookImmediateResponseSchema)({ id: 'r-62' })).toThrow()
  })
})

describe('webhookHeldResponseSchema', () => {
  test('names the held run, and refuses any other status', () => {
    const body = { id: 'r-71', status: 'held' as const }
    expect(decodeOrThrow(webhookHeldResponseSchema)(body)).toEqual(body)
    expect(() =>
      decodeOrThrow(webhookHeldResponseSchema)({ id: 'r-72', status: 'queued' })
    ).toThrow()
  })
})

describe('webhookAcceptedResponseSchema', () => {
  test('carries the accepted run under both keys, with its status', () => {
    const body = { id: 'r-51', runId: 'r-51', status: 'running' as const }
    expect(decodeOrThrow(webhookAcceptedResponseSchema)(body)).toEqual(body)
  })

  test('refuses an answer without its status or with a finished one', () => {
    expect(() =>
      decodeOrThrow(webhookAcceptedResponseSchema)({ id: 'r-52', runId: 'r-52' })
    ).toThrow()
    expect(() =>
      decodeOrThrow(webhookAcceptedResponseSchema)({
        id: 'r-53',
        runId: 'r-53',
        status: 'completed',
      })
    ).toThrow()
  })
})
