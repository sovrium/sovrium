/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { knownMailDisplayNameOf } from '@/domain/models/app/display-name-service'
import { logError } from '@/infrastructure/logging/logger'
import { traceAccountKeysRevoked } from './api-key-tombstones'
import {
  credentialAddedNotifierFor,
  type CredentialAddedNotifier,
} from './credential-added-email-handler'
import { endpointSucceeded, returnedBody, stringOf, type AuthMiddlewareCtx } from './hook-context'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { Auth } from '@/domain/models/app/auth'
import type { Languages } from '@/domain/models/app/languages'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** The adapter calls revocation needs, as every Better Auth context carries them. */
export interface ApiKeyRowWriter {
  readonly deleteMany: (input: {
    readonly model: string
    // Mutable, as Better Auth's adapter declares it.
    readonly where: Array<{ field: string; value: string }>
  }) => Promise<unknown>
}

/**
 * Delete every API key the account owns. A key is a credential that outlives
 * any session, so the acts that shut out whoever else holds the account (a
 * password reset, turning on two-step verification) end its keys too. Each
 * leaves its trace first (`api-key-tombstones.ts`), as a revocation by hand does;
 * a trace that cannot be written never keeps a key alive.
 */
const revokeAccountApiKeys = async (
  adapter: ApiKeyRowWriter,
  userId: string,
  database: DatabaseService | undefined
): Promise<void> => {
  if (database !== undefined) {
    await traceAccountKeysRevoked(database, userId).catch((error: unknown) => {
      logError('[api-key-trace] account revocation failed; the keys are revoked anyway', error)
    })
  }
  await adapter.deleteMany({ model: 'apikey', where: [{ field: 'referenceId', value: userId }] })
}

/**
 * The key revocation a password reset runs, bound to its instance's adapter
 * once `betterAuth` has returned (the reset callback is configured before the
 * instance exists). Unbound, as on an app that takes no API keys, it revokes
 * nothing.
 */
export const lateApiKeyRevoker = (database?: DatabaseService) => {
  const slot: { adapter?: Promise<ApiKeyRowWriter> } = {}
  return {
    revoke: async (userId: string): Promise<void> => {
      if (slot.adapter !== undefined) {
        await revokeAccountApiKeys(await slot.adapter, userId, database)
      }
    },
    bind: (context: Promise<{ readonly adapter: ApiKeyRowWriter }>): void => {
      slot.adapter = context.then((resolved) => resolved.adapter)
    },
  }
}

/** What Better Auth hands `onPasswordReset`: the account whose password was reset. */
type PasswordResetEvent = { readonly user: Readonly<Record<string, unknown>> }

/**
 * Better Auth's `onPasswordReset`, revoking the account's API keys before
 * `next` (the reset automations) runs. Better Auth already ends every session
 * on a reset (`revokeSessionsOnPasswordReset`); a key outlives sessions, so a
 * reset meant to shut someone out ends the keys too. `revoke` is absent when
 * the app takes no API keys.
 */
export const revokingApiKeysOnReset =
  (
    revoke: ((userId: string) => Promise<unknown>) | undefined,
    next: (event: PasswordResetEvent) => Promise<void>
  ) =>
  async (event: PasswordResetEvent): Promise<void> => {
    const userId = stringOf(event.user['id'])
    if (revoke !== undefined && userId !== undefined) await revoke(userId)
    await next(event)
  }

/** The paths that turn two-step verification on: the email-code method, and a confirmed authenticator. */
const TWO_FACTOR_ON_PATHS: ReadonlySet<string> = new Set([
  '/two-factor/enable',
  '/two-factor/verify-totp',
])

type SessionUser = { readonly id?: unknown; readonly twoFactorEnabled?: unknown }

/**
 * Whether this request is the one that turned two-step verification ON for a
 * signed-in account: it started without it, and left with a new session whose
 * account has it. A second-step SIGN-IN starts with no session, and adding an
 * authenticator to an account already protected starts with it on: neither
 * revokes anything.
 */
const turnedTwoFactorOn = (ctx: AuthMiddlewareCtx): string | undefined => {
  if (!TWO_FACTOR_ON_PATHS.has(ctx.path ?? '')) return undefined
  if (!endpointSucceeded(ctx.context.returned)) return undefined
  const before = ctx.context.session?.user as SessionUser | undefined
  const after = ctx.context.newSession?.user as SessionUser | undefined
  if (before === undefined || before.twoFactorEnabled === true) return undefined
  if (after?.twoFactorEnabled !== true) return undefined
  return stringOf(after.id)
}

/**
 * Once two-step verification is on, end every OTHER session of the account,
 * revoke its API keys and end every connection it gave an OAuth client:
 * whoever held the account before it was protected keeps nothing. The session
 * that turned it on (the one Better Auth just issued) stays signed in.
 */
const revokeAfterTwoFactorOn = async (
  ctx: AuthMiddlewareCtx,
  {
    apiKeys,
    database,
    endOAuthConnections,
  }: Pick<CredentialLifecycle, 'apiKeys' | 'database' | 'endOAuthConnections'>
) => {
  const userId = turnedTwoFactorOn(ctx)
  if (userId === undefined) return
  const kept = ctx.context.newSession?.session.token
  const sessions = await ctx.context.internalAdapter.listSessions(userId)
  const others = sessions.map((session) => session.token).filter((token) => token !== kept)
  if (others.length > 0) await ctx.context.internalAdapter.deleteSessions(others)
  if (apiKeys) await revokeAccountApiKeys(ctx.context.adapter, userId, database)
  if (endOAuthConnections !== undefined) {
    await endOAuthConnections({ userId, cause: 'two_factor_enabled', actorId: userId })
  }
}

/** Mail the owner of a key or a passkey that was just added. */
const noticeAddedCredential = async (ctx: AuthMiddlewareCtx, notify: CredentialAddedNotifier) => {
  const kind =
    ctx.path === '/api-key/create'
      ? 'apiKey'
      : ctx.path === '/passkey/verify-registration'
        ? 'passkey'
        : undefined
  if (kind === undefined || !endpointSucceeded(ctx.context.returned)) return
  const added = await returnedBody(ctx.context.returned)
  // A key names its owner (it may be minted for an account server-side, as the
  // device flow does); a passkey is always the signed-in account's own.
  const ownerId =
    kind === 'apiKey'
      ? stringOf(added['referenceId'])
      : (stringOf(added['userId']) ?? stringOf(ctx.context.session?.user.id))
  if (ownerId === undefined) return
  const owner = await ctx.context.internalAdapter.findUserById(ownerId)
  if (owner === null) return
  const { language } = owner as { readonly language?: string | null }
  await notify({ email: owner.email, name: owner.name, language }, kind, stringOf(added['name']))
}

/** How an instance applies the credential rules. */
export interface CredentialLifecycle {
  /** The owner's notice when a key or a passkey is added. */
  readonly notify: CredentialAddedNotifier
  /** Whether the app takes API keys at all (else there is no key to revoke). */
  readonly apiKeys: boolean
  /** Where a revoked key's trace is written; absent, none is. */
  readonly database?: DatabaseService
  /** Ends every connection the account gave an OAuth client; absent, none is ended. */
  readonly endOAuthConnections?: AuthHookPolicies['endOAuthConnections']
}

/**
 * The credential rules of an app: its notice in its own name and languages,
 * the database a revoked key's trace is written to, and how the account's
 * OAuth client connections are ended.
 */
export const credentialLifecycleOf = (
  authConfig: Auth | undefined,
  instance:
    | {
        readonly appMeta?: {
          readonly name?: string
          readonly displayName?: string
          readonly languages?: Languages
        }
        readonly database?: DatabaseService
      }
    | undefined,
  policies?: Pick<CredentialLifecycle, 'endOAuthConnections'>
): CredentialLifecycle => {
  const { appMeta, database } = instance ?? {}
  const endOAuthConnections = policies?.endOAuthConnections
  return {
    notify: credentialAddedNotifierFor(knownMailDisplayNameOf(appMeta), appMeta?.languages),
    apiKeys: Boolean(authConfig?.apiKeys),
    ...(database === undefined ? {} : { database }),
    ...(endOAuthConnections === undefined ? {} : { endOAuthConnections }),
  }
}

/**
 * The after half of the credential rules: a key or a passkey added is mailed
 * to its owner, and turning two-step verification on revokes every other
 * session, every API key and every OAuth client connection of the account.
 */
export async function applyCredentialLifecycleAfterHooks(
  ctx: AuthMiddlewareCtx,
  options: CredentialLifecycle
): Promise<void> {
  await revokeAfterTwoFactorOn(ctx, options)
  await noticeAddedCredential(ctx, options.notify)
}
