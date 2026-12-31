/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { SignatureEvidenceRepository } from '@/application/ports/repositories/signatures/signature-evidence-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { PdfSealer } from '@/application/ports/services/pdf-sealer'
import { TimestampAuthority } from '@/application/ports/services/timestamp-authority'
import { DatabaseError } from '@/domain/errors'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { sweepSignatureRequests } from './end-signature-request'
import type { App } from '@/domain/models/app'

const app = {
  name: 'hr-signing',
  tables: [{ id: 1, name: 'contracts', fields: [] }],
  signatures: [
    {
      ...{ name: 'employment_contract', table: 'contracts', signers: [{ name: 'employee' }] },
      ...{ output: {}, evidence: { keep: '1y' } },
    },
  ],
} as unknown as App

const down = () => Effect.fail(new DatabaseError('The database did not answer', 'test'))

/** One pass over the requests named, those of `failing` never read; the moves it made. */
const sweep = (due: {
  readonly overdue: readonly string[]
  readonly sealing: readonly string[] | 'unreadable'
  readonly failing: readonly string[]
}) => {
  const ended = (requestId: string) =>
    due.overdue.includes(requestId) ? ('signing' as const) : ('sealing' as const)
  const requests = {
    overdue: () => Effect.succeed(due.overdue),
    sealing: due.sealing === 'unreadable' ? down() : Effect.succeed(due.sealing),
    read: (id: string) =>
      due.failing.includes(id)
        ? down()
        : Effect.succeed({
            ...{ id, flowName: 'employment_contract', recordId: `record-${id}` },
            ...{ status: ended(id), statements: {} },
          }),
    end: () => Effect.succeed({}),
  } as unknown as SignatureRequestRepository['Service']
  const evidence = {
    readChain: () => Effect.succeed([]),
    completedWithoutOutputs: Effect.succeed([]),
  } as unknown as SignatureEvidenceRepository['Service']
  // The pass asks for more than these requests reach: none has a frozen document to write.
  const program = sweepSignatureRequests(() => Effect.void, app).pipe(
    Effect.provideService(SignatureRequestRepository, requests),
    Effect.provideService(SignatureEvidenceRepository, evidence),
    Effect.provideService(PdfSealer, {
      configured: Effect.undefined,
    } as unknown as PdfSealer['Service']),
    Effect.provideService(TimestampAuthority, {
      authority: Effect.undefined,
    } as unknown as TimestampAuthority['Service']),
    withinReach(NEUTRAL_REACH)
  )
  return Effect.runPromise(
    program.pipe(Effect.provide(UNREACHED as Context.Context<Effect.Services<typeof program>>))
  ).then((moves) => moves.map(({ trigger }) => `${trigger.requestId} ${trigger.event}`))
}

const UNREACHED: Context.Context<never> = Context.empty()

describe('sweepSignatureRequests', () => {
  test('completes each request whose last signature was given', async () => {
    expect(await sweep({ overdue: [], sealing: ['a', 'b'], failing: [] })).toEqual([
      'a completed',
      'b completed',
    ])
  })

  test('one request that cannot complete does not hold the others', async () => {
    expect(await sweep({ overdue: ['late'], sealing: ['a', 'b', 'c'], failing: ['b'] })).toEqual([
      'late expired',
      'a completed',
      'c completed',
    ])
  })

  test('one request that cannot expire does not hold the others', async () => {
    expect(await sweep({ overdue: ['x', 'y'], sealing: ['a'], failing: ['x'] })).toEqual([
      'y expired',
      'a completed',
    ])
  })

  test('requests that cannot be listed do not undo the moves already made', async () => {
    expect(await sweep({ overdue: ['late'], sealing: 'unreadable', failing: [] })).toEqual([
      'late expired',
    ])
  })
})
