/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import { ConnectionCredentialRequestRepository } from '@/application/ports/repositories/connections/connection-credential-request-repository'
import { ConnectionRepository } from '@/application/ports/repositories/connections/connection-repository'
import {
  ConnectionTokenDatabaseError,
  ConnectionTokenRepository,
} from '@/application/ports/repositories/connections/connection-token-repository'
import { completeCredentialRequest, sweepExpiredCredentialRequests } from './credential-requests'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

const conn = { name: 'client-drive', type: 'oauth2', props: { scope: 'app' } } as const

/** The services every program here reads, over one in-memory link and token store. */
const world = (
  input: {
    readonly swept?: readonly { id: string; used: boolean }[]
    readonly storeFails?: boolean
  } = {}
) => {
  const audit: AuditLogEntry[] = []
  const stored: string[] = []
  const usedIds = new Set<string>()
  const provide = <A, E>(
    program: Effect.Effect<
      A,
      E,
      | AuditLogRepository
      | ConnectionRepository
      | ConnectionTokenRepository
      | ConnectionCredentialRequestRepository
    >
  ) =>
    program.pipe(
      Effect.provideService(AuditLogRepository, {
        append: (entry: AuditLogEntry) => Effect.sync(() => void audit.push(entry)),
      } as unknown as AuditLogRepository['Service']),
      Effect.provideService(ConnectionRepository, {
        findByName: () => Effect.succeed({ id: 'c-drive' }),
        upsertByName: () => Effect.succeed({ id: 'c-drive' }),
      } as unknown as ConnectionRepository['Service']),
      Effect.provideService(ConnectionTokenRepository, {
        findAppSummary: () => Effect.void,
        upsertForApp: (row: { accessToken: string }) =>
          input.storeFails === true
            ? Effect.fail(new ConnectionTokenDatabaseError({ cause: 'disk full' }))
            : Effect.sync(() => void stored.push(row.accessToken)),
      } as unknown as ConnectionTokenRepository['Service']),
      Effect.provideService(ConnectionCredentialRequestRepository, {
        // The repository's compare-and-set: only the first claim of an id wins.
        claim: ({ id }: { id: string }) =>
          Effect.sync(() => {
            if (usedIds.has(id)) return false
            usedIds.add(id)
            return true
          }),
        release: ({ id }: { id: string }) => Effect.sync(() => void usedIds.delete(id)),
        deleteExpired: () =>
          Effect.succeed(
            (input.swept ?? []).map((row) => ({ ...row, connection: 'client-drive' }))
          ),
      } as unknown as ConnectionCredentialRequestRepository['Service'])
    )
  return { audit, stored, usedIds, provide }
}

const completion = (accessToken: string) =>
  completeCredentialRequest({
    conn,
    request: { id: 'req-1', askedBy: 'admin-1' },
    credential: { accessToken, refreshToken: undefined, expiresAt: undefined },
    account: 'clara@client.example',
    now: new Date('2026-11-11T10:00:00.000Z'),
  })

describe('completeCredentialRequest', () => {
  test('two completions of one link store one token; the loser stores nothing', async () => {
    const { audit, stored, provide } = world()
    const [first, second] = await Effect.runPromise(
      provide(Effect.all([completion('token-first'), completion('token-second')]))
    )
    expect([first, second]).toEqual(['completed', 'lost'])
    expect(stored).toEqual(['token-first'])
    expect(audit.map((entry) => entry.action)).toEqual(['connection.credential_request.completed'])
    expect(audit[0]?.metadata).toEqual({
      requestId: 'req-1',
      askedBy: 'admin-1',
      replaced: false,
      account: 'clara@client.example',
    })
  })
})

describe('completeCredentialRequest when the token cannot be stored', () => {
  test('gives the claim back, so the link still works, and writes no completion', async () => {
    const { audit, usedIds, provide } = world({ storeFails: true })
    const failed = await Effect.runPromise(provide(Effect.result(completion('token-lost'))))
    expect(failed._tag).toBe('Failure')
    expect(usedIds.has('req-1')).toBe(false)
    expect(audit).toEqual([])
  })
})

describe('sweepExpiredCredentialRequests', () => {
  test('writes one expired entry per unused link removed and none for a used one', async () => {
    const { audit, provide } = world({
      swept: [
        { id: 'unused-1', used: false },
        { id: 'used-1', used: true },
        { id: 'unused-2', used: false },
      ],
    })
    const removed = await Effect.runPromise(
      provide(sweepExpiredCredentialRequests({ now: new Date('2026-11-11T10:00:00.000Z') }))
    )
    expect(removed).toBe(3)
    expect(audit.map((entry) => [entry.action, entry.metadata?.['requestId']])).toEqual([
      ['connection.credential_request.expired', 'unused-1'],
      ['connection.credential_request.expired', 'unused-2'],
    ])
  })
})
