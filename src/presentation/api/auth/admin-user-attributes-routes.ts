/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/auth/admin/set-user-attributes` — an administrator sets the
 * values declared in `auth.attributes` on one account (`{ userId, attributes }`,
 * `null` clearing one).
 *
 * The gate is the one every `/api/auth/admin/*` route has: a signed-out caller
 * is answered as there (401, `applyAuthCheckMiddleware`), a signed-in caller
 * who is not admin-equivalent 404 (`applyAdminRoleCheckMiddleware`), both before
 * this handler runs. An app that declares no attribute answers 404. The values
 * are judged whole against their declarations (`validateAttributeWrite`): a
 * refusal names the attribute and changes nothing. Each change is recorded in
 * the audit log as `user.attributes.changed`, naming the attributes, never
 * their values. No other door writes them: every self-service body drops the
 * key (`account-preferences.ts`).
 */

import { Data, Effect } from 'effect'
import { closeLiveConnectionsOnGrantChange } from '@/application/use-cases/auth/close-live-connections'
import { recordAttributesChange } from '@/application/use-cases/auth/record-user-acts'
import { NotFoundError, ValidationError } from '@/domain/errors'
import {
  adminSetUserAttributesRequestSchema,
  adminSetUserAttributesResponseSchema,
} from '@/domain/models/api/auth/auth'
import {
  storedAttributesOf,
  validateAttributeWrite,
} from '@/domain/models/app/auth/attributes-validation'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { validatedBody } from '@/presentation/api/runtime/validate-request'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { Context, Hono } from 'hono'

type AuthInstance = ReturnType<typeof createAuthInstance>

/** The account store could not be read or written: a server fault, answered as one (500). */
class AccountStoreError extends Data.TaggedError('AccountStoreError')<{
  readonly message: string
  readonly cause: unknown
}> {}

/** One call to the authentication engine, its failure a typed store fault. */
const engineCall = <A>(message: string, call: () => Promise<A>) =>
  Effect.tryPromise({ try: call, catch: (cause) => new AccountStoreError({ message, cause }) })

/** The Better Auth context, through which the account row is read and written. */
const authContext = (authInstance: AuthInstance) =>
  engineCall('The authentication context could not be read', async () => authInstance.$context)

/** The id of the administrator making the request (the middleware has admitted her). */
const callerId = (authInstance: AuthInstance, c: Context) =>
  engineCall(
    'The session could not be read',
    async () => (await authInstance.api.getSession({ headers: c.req.raw.headers }))?.user.id ?? ''
  )

const setUserAttributes = Effect.fn('auth.set-user-attributes')(function* (
  c: Context,
  authInstance: AuthInstance,
  app: App
) {
  const declared = app.auth?.attributes ?? []
  if (declared.length === 0) return yield* Effect.fail(new NotFoundError('Not found'))
  const parsed = yield* validatedBody(c, adminSetUserAttributesRequestSchema)
  if (!parsed.success) return parsed.response
  const { userId, attributes } = parsed.data
  const ctx = yield* authContext(authInstance)
  const user = yield* engineCall('The account could not be read', async () =>
    ctx.internalAdapter.findUserById(userId)
  )
  if (user === null) return yield* Effect.fail(new NotFoundError('Not found'))
  const verdict = validateAttributeWrite(
    declared,
    storedAttributesOf((user as { readonly attributes?: unknown }).attributes),
    attributes
  )
  if (!verdict.ok) return yield* Effect.fail(new ValidationError(verdict.message))
  // The audit entry first: when it cannot be stored, the account keeps its values.
  const adminId = yield* callerId(authInstance, c)
  yield* recordAttributesChange({ adminId, userId, changed: Object.keys(attributes) })
  yield* engineCall('The account could not be written', async () =>
    ctx.internalAdapter.updateUser(userId, { attributes: verdict.values })
  )
  // A live connection whose rows the values decided is closed, as a role change closes it.
  yield* closeLiveConnectionsOnGrantChange(userId)
  return yield* respondWith(
    c,
    Effect.succeed({ success: true as const, userId, attributes: verdict.values }),
    adminSetUserAttributesResponseSchema
  )
})

/** Mount `POST /api/auth/admin/set-user-attributes`, before the Better Auth catch-all. */
export const chainAdminUserAttributesRoutes = (
  honoApp: Readonly<Hono>,
  authInstance: AuthInstance,
  app: App | undefined
): Readonly<Hono> =>
  honoApp.post('/api/auth/admin/set-user-attributes', (c) =>
    app === undefined
      ? c.notFound()
      : runHandlerEffect(c, answerFailures(c, setUserAttributes(c, authInstance, app)))
  )
