/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError, createAuthMiddleware } from 'better-auth/api'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { connectionNamesItsOrganization } from '@/domain/models/app/auth/oauth-connection-organization-service'
import { logError } from '@/infrastructure/logging/logger'
import { oauthStoredTokenKey } from '../oauth-stored-token-key'
import type { Auth } from '@/domain/models/app/auth'
import type { BetterAuthPlugin } from 'better-auth'

/**
 * The token endpoint reads whether the connection a grant was issued on still
 * stands, as the MCP endpoint (`mcp/oauth-connection-standing.ts`), the claims
 * endpoint and introspection (`auth/oauth-token-standing.ts`) read it for an
 * access token.
 *
 * A connection is a person's consent to a client. Disconnecting the client, a
 * ban, a password reset, turning on two-step verification and the account's
 * deletion each remove it, but none of them need end the session a code was
 * allowed in, and the provider judges a code by that session only. So, before
 * the provider runs:
 *
 * - an `authorization_code` grant is refused `invalid_grant` unless the person
 *   holds a consent for the client given no later than the code was issued: a
 *   code obtained before a disconnect stays refused after she connects the
 *   client again, because the new consent is younger than the code;
 * - a `refresh_token` grant is refused `invalid_grant` unless she holds a
 *   consent given no later than the refresh token was created, and the refusal
 *   deletes the pair's refresh and stored access tokens that no consent covers,
 *   so what an interrupted ending left behind is gone at its first use.
 *
 * A refused refresh token goes on the audit trail once (`ai_client.refresh_refused`,
 * through `onRefreshRefused`): the refusal deletes it, so a retry finds no row.
 *
 * In an app serving organisations a connection works in one: the consent judged
 * is the one given for it, and a person who no longer belongs to it, or a grant
 * naming none, is refused the same way.
 *
 * A client that skips consent holds no connection and is not judged here. A
 * code or refresh token this server has no row for is left to the provider,
 * which refuses it in its own words, and records nothing: a caller holding no
 * token this server issued cannot write the trail. A read that fails is not taken for a
 * refusal: the request fails as a server error, and the client keeps its grant.
 */

/** The Better Auth `before`-hook context (same derivation as the other guards'). */
type GrantCtx = Parameters<typeof createAuthMiddleware>[0] extends (ctx: infer C) => unknown
  ? C
  : never

/** One stored row, as the adapter hands it back. */
type StoredRow = Readonly<Record<string, unknown>>

/** The person, the client and the instant a grant was issued, read from its stored row. */
interface IssuedGrant {
  readonly userId: string
  readonly clientId: string
  readonly issuedAt: Date
  /** The organisation its connection works in, in an app serving several. */
  readonly organizationId: string | undefined
}

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** A stored instant: a `Date`, epoch milliseconds, or text. */
const instantOf = (value: unknown): Date | undefined => {
  if (value === null || value === undefined) return undefined
  const date = value instanceof Date ? value : new Date(value as string | number)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** The person and client a code's stored value names, beside the row's creation time. */
const codeGrantOf = (row: StoredRow | null): IssuedGrant | undefined => {
  if (row === null) return undefined
  const value = parseJsonText(String(row['value'])) as
    | {
        readonly userId?: unknown
        readonly query?: { readonly client_id?: unknown }
        readonly referenceId?: unknown
      }
    | null
    | undefined
  const userId = textOf(value?.userId)
  const clientId = textOf(value?.query?.client_id)
  const issuedAt = instantOf(row['createdAt'])
  return userId === undefined || clientId === undefined || issuedAt === undefined
    ? undefined
    : { userId, clientId, issuedAt, organizationId: textOf(value?.referenceId) }
}

/** The person and client a stored refresh token names, and when it was created. */
const refreshGrantOf = (row: StoredRow | null): IssuedGrant | undefined => {
  if (row === null) return undefined
  const userId = textOf(row['userId'])
  const clientId = textOf(row['clientId'])
  const issuedAt = instantOf(row['createdAt'])
  return userId === undefined || clientId === undefined || issuedAt === undefined
    ? undefined
    : { userId, clientId, issuedAt, organizationId: textOf(row['referenceId']) }
}

/** The grant the request redeems, read from its stored row; `undefined` when there is none to judge. */
const presentedGrantOf = async (ctx: GrantCtx): Promise<IssuedGrant | undefined> => {
  const body = (ctx.body ?? {}) as Readonly<Record<string, unknown>>
  const grantType = body['grant_type']
  if (grantType === 'authorization_code') {
    const code = textOf(body['code'])
    if (code === undefined) return undefined
    const row = await ctx.context.internalAdapter.findVerificationValue(oauthStoredTokenKey(code))
    return codeGrantOf((row ?? null) as StoredRow | null)
  }
  if (grantType === 'refresh_token') {
    const token = textOf(body['refresh_token'])
    if (token === undefined) return undefined
    const row = await ctx.context.adapter.findOne<StoredRow>({
      model: 'oauthRefreshToken',
      where: [{ field: 'token', value: oauthStoredTokenKey(token) }],
    })
    return refreshGrantOf(row)
  }
  return undefined
}

/** Whether the client is one that skips consent, and so holds no connection to judge. */
export const skipsConsent = async (
  ctx: Pick<GrantCtx, 'context'>,
  clientId: string
): Promise<boolean> => {
  const client = await ctx.context.adapter.findOne<StoredRow>({
    model: 'oauthClient',
    where: [{ field: 'clientId', value: clientId }],
  })
  return client?.['skipConsent'] === true
}

/** Whether the person still belongs to the organisation the grant's connection works in. */
const belongsThere = async (ctx: GrantCtx, grant: IssuedGrant): Promise<boolean> =>
  grant.organizationId === undefined ||
  (await ctx.context.adapter.findOne<StoredRow>({
    model: 'member',
    where: [
      { field: 'userId', value: grant.userId },
      { field: 'organizationId', value: grant.organizationId },
    ],
  })) !== null

/**
 * The oldest consent the person holds for the client, in the organisation the
 * grant names, or `undefined` when she holds none.
 */
const oldestConsentOf = async (ctx: GrantCtx, grant: IssuedGrant): Promise<Date | undefined> => {
  const consents = await ctx.context.adapter.findMany<StoredRow>({
    model: 'oauthConsent',
    where: [
      { field: 'userId', value: grant.userId },
      { field: 'clientId', value: grant.clientId },
    ],
  })
  return consents
    .filter((consent) => textOf(consent['referenceId']) === grant.organizationId)
    .map((consent) => instantOf(consent['createdAt']))
    .filter((at): at is Date => at !== undefined)
    .reduce<Date | undefined>(
      (oldest, at) => (oldest === undefined || at < oldest ? at : oldest),
      undefined
    )
}

/**
 * Delete the connection's refresh and stored access tokens that no consent covers:
 * every one when she holds none, else those created before her oldest consent.
 * A connection she made again after the ending keeps its own tokens.
 */
const deleteUncoveredTokens = async (
  ctx: GrantCtx,
  grant: IssuedGrant,
  oldestConsent: Date | undefined
): Promise<void> => {
  const where = [
    { field: 'userId', value: grant.userId },
    { field: 'clientId', value: grant.clientId },
    // Her connections of this client to other organisations keep their tokens.
    ...(grant.organizationId === undefined
      ? []
      : [{ field: 'referenceId', value: grant.organizationId }]),
    ...(oldestConsent === undefined
      ? []
      : [{ field: 'createdAt', value: oldestConsent, operator: 'lt' as const }]),
  ]
  await ctx.context.adapter.deleteMany({ model: 'oauthRefreshToken', where })
  await ctx.context.adapter.deleteMany({ model: 'oauthAccessToken', where })
}

/** What the token endpoint answers a grant whose connection has ended: the provider's own refusal. */
const endedGrant = () =>
  new APIError('BAD_REQUEST', {
    error: 'invalid_grant',
    error_description: 'the grant is no longer valid',
  })

/** Where a refused refresh token is recorded: the account and the client it named. Never rejects. */
export type RefreshRefusedRecorder = (grant: {
  readonly userId: string
  readonly clientId: string
}) => Promise<void>

/**
 * Judge one token request: throw `invalid_grant` when the grant it redeems was
 * issued on a connection that no longer stands. Any other request goes on. A
 * refused refresh token is removed, then recorded through `onRefreshRefused`.
 */
export const refuseEndedGrant = async (
  ctx: GrantCtx,
  onRefreshRefused?: RefreshRefusedRecorder,
  authConfig?: Auth
): Promise<void> => {
  const grant = await presentedGrantOf(ctx)
  if (grant === undefined || (await skipsConsent(ctx, grant.clientId))) return
  const stands =
    connectionNamesItsOrganization({ auth: authConfig }, grant.organizationId) &&
    (await belongsThere(ctx, grant))
  const oldestConsent = stands ? await oldestConsentOf(ctx, grant) : undefined
  if (oldestConsent !== undefined && oldestConsent <= grant.issuedAt) return
  if ((ctx.body as Readonly<Record<string, unknown>>)['grant_type'] === 'refresh_token') {
    await deleteUncoveredTokens(ctx, grant, oldestConsent)
    // Swallowed on purpose: the trail entry must never turn the refusal into a server error.
    await onRefreshRefused?.({ userId: grant.userId, clientId: grant.clientId }).catch(
      (cause: unknown) => logError('[oauth] the refused refresh could not be recorded', cause)
    )
  }
  throw endedGrant()
}

/** The plugin running the judgement before the token endpoint. */
export const buildOauthGrantStandingPlugin = (
  onRefreshRefused?: RefreshRefusedRecorder,
  authConfig?: Auth
): BetterAuthPlugin => ({
  id: 'sovrium-oauth-grant-standing',
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === '/oauth2/token',
        handler: createAuthMiddleware(async (ctx) => {
          await refuseEndedGrant(ctx, onRefreshRefused, authConfig).catch((cause: unknown) => {
            if (cause instanceof APIError) throw cause
            logError('[oauth] the token endpoint could not read whether the grant stands', cause)
            throw new APIError('INTERNAL_SERVER_ERROR', { error: 'server_error' })
          })
        }),
      },
    ],
  },
})
