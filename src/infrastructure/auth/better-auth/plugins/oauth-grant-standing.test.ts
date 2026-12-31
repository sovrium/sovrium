/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { refuseEndedGrant } from './oauth-grant-standing'

const SECOND = 1000
const ISSUED = Date.UTC(2026, 11, 4, 9, 0, 0)

const keyOf = (value: string) => new Bun.CryptoHasher('sha256').update(value).digest('base64url')

interface Store {
  readonly consents: ReadonlyArray<{ readonly createdAt: Date; readonly referenceId?: string }>
  readonly skipConsent?: boolean
  readonly codeCreatedAt?: Date
  readonly refreshCreatedAt?: Date
  /** The organisation the refresh token works in. */
  readonly organization?: string
  /** The organisations margaux belongs to. */
  readonly memberOf?: ReadonlyArray<string>
}

type Where = ReadonlyArray<{
  readonly field: string
  readonly value: unknown
  readonly operator?: string
}>

/** A token request context over a fake store, recording every delete. */
const contextOver = (store: Store, body: Readonly<Record<string, unknown>>) => {
  const deletes: Array<{ readonly model: string; readonly where: Where }> = []
  const adapter = {
    findOne: async ({ model, where }: { model: string; where: Where }) => {
      if (model === 'oauthClient') return { clientId: 'sync', skipConsent: store.skipConsent }
      if (model === 'oauthRefreshToken' && store.refreshCreatedAt !== undefined) {
        return where[0]?.value === keyOf('refresh-1')
          ? {
              userId: 'margaux',
              clientId: 'sync',
              createdAt: store.refreshCreatedAt,
              referenceId: store.organization,
            }
          : null
      }
      if (model === 'member') {
        const named = where.find(({ field }) => field === 'organizationId')?.value
        return store.memberOf?.includes(String(named)) === true ? { id: 'm1' } : null
      }
      return null
    },
    findMany: async () => store.consents,
    deleteMany: async (input: { model: string; where: Where }) => {
      deletes.push(input)
      return 0
    },
  }
  const internalAdapter = {
    findVerificationValue: async (identifier: string) =>
      store.codeCreatedAt !== undefined && identifier === keyOf('code-1')
        ? {
            id: 'v1',
            value: JSON.stringify({ userId: 'margaux', query: { client_id: 'sync' } }),
            createdAt: store.codeCreatedAt,
          }
        : null,
  }
  const ctx = { path: '/oauth2/token', body, context: { adapter, internalAdapter } }
  return { ctx: ctx as unknown as Parameters<typeof refuseEndedGrant>[0], deletes }
}

const refreshing = { grant_type: 'refresh_token', refresh_token: 'refresh-1', client_id: 'sync' }
const redeeming = { grant_type: 'authorization_code', code: 'code-1', client_id: 'sync' }

const refusal = async (promise: Promise<void>) => {
  const outcome = await promise.then(
    () => undefined,
    (error: unknown) => error
  )
  return outcome instanceof APIError ? (outcome.body as { error?: unknown }).error : outcome
}

/** A trail that cannot be written. */
const failingRecorder = () => Promise.reject(new Error('the trail is unreachable'))

describe('refuseEndedGrant', () => {
  test('a code issued after the consent stands', async () => {
    const { ctx } = contextOver(
      { consents: [{ createdAt: new Date(ISSUED) }], codeCreatedAt: new Date(ISSUED) },
      redeeming
    )
    expect(await refusal(refuseEndedGrant(ctx))).toBeUndefined()
  })

  test('a code with no consent left is refused, and no token is deleted', async () => {
    const { ctx, deletes } = contextOver(
      { consents: [], codeCreatedAt: new Date(ISSUED) },
      redeeming
    )
    expect(await refusal(refuseEndedGrant(ctx))).toBe('invalid_grant')
    expect(deletes).toEqual([])
  })

  test('a code issued before a newer consent is refused', async () => {
    const { ctx } = contextOver(
      { consents: [{ createdAt: new Date(ISSUED + 2 * SECOND) }], codeCreatedAt: new Date(ISSUED) },
      redeeming
    )
    expect(await refusal(refuseEndedGrant(ctx))).toBe('invalid_grant')
  })

  test('a refresh token with no consent is refused, and the pair’s tokens are deleted', async () => {
    const { ctx, deletes } = contextOver(
      { consents: [], refreshCreatedAt: new Date(ISSUED) },
      refreshing
    )
    expect(await refusal(refuseEndedGrant(ctx))).toBe('invalid_grant')
    expect(deletes.map((entry) => entry.model)).toEqual(['oauthRefreshToken', 'oauthAccessToken'])
    expect(deletes[0]?.where).toEqual([
      { field: 'userId', value: 'margaux' },
      { field: 'clientId', value: 'sync' },
    ])
  })

  test('a refresh token of an organisation stands on the consent given for it, while she belongs', async () => {
    const consents = [{ createdAt: new Date(ISSUED), referenceId: 'org-1' }]
    const store = { consents, refreshCreatedAt: new Date(ISSUED), organization: 'org-1' }
    const standing = contextOver({ ...store, memberOf: ['org-1'] }, refreshing)
    expect(await refusal(refuseEndedGrant(standing.ctx))).toBeUndefined()

    const left = contextOver({ ...store, memberOf: ['org-2'] }, refreshing)
    expect(await refusal(refuseEndedGrant(left.ctx))).toBe('invalid_grant')
    // Her connection of the same client to another organisation keeps its tokens
    expect(left.deletes[0]?.where).toContainEqual({ field: 'referenceId', value: 'org-1' })

    const elsewhere = contextOver(
      { ...store, organization: 'org-2', memberOf: ['org-1', 'org-2'] },
      refreshing
    )
    expect(await refusal(refuseEndedGrant(elsewhere.ctx))).toBe('invalid_grant')
  })

  test('a refresh token naming no organisation is refused once the app serves them', async () => {
    const serving = { strategies: [], organizations: {} } as unknown as Parameters<
      typeof refuseEndedGrant
    >[2]
    const { ctx } = contextOver(
      { consents: [{ createdAt: new Date(ISSUED) }], refreshCreatedAt: new Date(ISSUED) },
      refreshing
    )
    expect(await refusal(refuseEndedGrant(ctx))).toBeUndefined()
    expect(await refusal(refuseEndedGrant(ctx, undefined, serving))).toBe('invalid_grant')
  })

  test('a refused refresh token is recorded once, after its tokens are deleted', async () => {
    const { ctx, deletes } = contextOver(
      { consents: [], refreshCreatedAt: new Date(ISSUED) },
      refreshing
    )
    const recorded: unknown[] = []
    const recorder = (input: { readonly userId: string; readonly clientId: string }) => {
      recorded.push({ ...input, deletedBefore: deletes.length })
      return Promise.resolve()
    }
    expect(await refusal(refuseEndedGrant(ctx, recorder))).toBe('invalid_grant')
    expect(recorded).toEqual([{ userId: 'margaux', clientId: 'sync', deletedBefore: 2 }])
  })

  test('a recorder that fails leaves the refusal as it is', async () => {
    const { ctx } = contextOver({ consents: [], refreshCreatedAt: new Date(ISSUED) }, refreshing)
    expect(await refusal(refuseEndedGrant(ctx, failingRecorder))).toBe('invalid_grant')
  })

  test('a refused code writes no refresh entry', async () => {
    const { ctx } = contextOver({ consents: [], codeCreatedAt: new Date(ISSUED) }, redeeming)
    const recorded: unknown[] = []
    const recorder = (input: unknown) => {
      recorded.push(input)
      return Promise.resolve()
    }
    expect(await refusal(refuseEndedGrant(ctx, recorder))).toBe('invalid_grant')
    expect(recorded).toEqual([])
  })

  test('a refresh token older than a renewed consent deletes only what that consent does not cover', async () => {
    const renewed = new Date(ISSUED + 5 * SECOND)
    const { ctx, deletes } = contextOver(
      { consents: [{ createdAt: renewed }], refreshCreatedAt: new Date(ISSUED) },
      refreshing
    )
    expect(await refusal(refuseEndedGrant(ctx))).toBe('invalid_grant')
    expect(deletes[0]?.where.at(-1)).toEqual({ field: 'createdAt', value: renewed, operator: 'lt' })
  })

  test('a client that skips consent is not judged', async () => {
    const { ctx } = contextOver(
      { consents: [], skipConsent: true, refreshCreatedAt: new Date(ISSUED) },
      refreshing
    )
    expect(await refusal(refuseEndedGrant(ctx))).toBeUndefined()
  })

  test('a token this server has no row for is left to the provider', async () => {
    const { ctx } = contextOver(
      { consents: [] },
      { grant_type: 'refresh_token', refresh_token: 'unknown' }
    )
    expect(await refusal(refuseEndedGrant(ctx))).toBeUndefined()
  })

  test('other grants go on untouched', async () => {
    const { ctx } = contextOver({ consents: [] }, { grant_type: 'client_credentials' })
    expect(await refusal(refuseEndedGrant(ctx))).toBeUndefined()
  })
})
