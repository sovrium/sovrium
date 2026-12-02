/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { makeAuthHookPolicies } from '@/infrastructure/server/auth-hook-policies'
import { createAuthInstance } from './auth'
import { AuthError } from './auth-error'
import { Auth, type AuthAccountWriter } from './auth-service'
import { runAsServerWrite } from './server-write-context'
import type { Auth as AuthConfig } from '@/domain/models/app/auth'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { SecurityEventPublisherShape } from '@/infrastructure/telemetry/security-events/security-event-stream'

// Re-export AuthError for convenience
export { AuthError }

/**
 * Re-exported so `import { Auth, createAuthLayer } from './layer'` keeps
 * working for the callers that need both.
 *
 * The tag itself now lives in `./auth-service`, which is loadable WITHOUT the
 * `better-auth` package. Importing THIS module pulls `./auth` and with it the
 * entire Better Auth graph, so anything that needs only the tag — the app
 * layer, the bootstrap use-cases — must import it from `./auth-service`
 * instead. See `NoAuthLayer` there for why the split exists.
 */
export { Auth }

/**
 * Create an Auth Layer with a specific auth configuration
 *
 * This allows us to create an Auth layer with app-specific configuration
 * (e.g., with admin plugin enabled) instead of using the default instance.
 *
 * @param authConfig - Optional auth configuration from app schema
 * @returns Layer providing Auth service with the specified configuration
 */
export const createAuthLayer = (
  authConfig: AuthConfig | undefined,
  database: DatabaseService,
  securityEvents?: SecurityEventPublisherShape
): Layer.Layer<Auth> => {
  // No request reaches this instance's hooks with the server's services, so
  // its policies bind the repositories they read, over the same database, and
  // its security events go to the publisher of the runtime that built it.
  const authInstance = createAuthInstance(authConfig, {
    policies: makeAuthHookPolicies(database),
    database,
    ...(securityEvents === undefined ? {} : { securityEvents }),
  })

  return Layer.succeed(
    Auth,
    Auth.of({
      api: authInstance.api,
      handler: authInstance.handler,
      accountWriter: async () => {
        const context = await authInstance.$context
        const createUser: AuthAccountWriter['createUser'] = async (user, source) =>
          await runAsServerWrite(context, () => context.internalAdapter.createUser(user, source))
        return {
          ...context.internalAdapter,
          // A server-side creation runs outside any request: see runAsServerWrite.
          createUser,
          hashPassword: context.password.hash,
        }
      },

      getSession: (headers) =>
        Effect.tryPromise({
          try: () => authInstance.api.getSession({ headers }),
          catch: (error) => new AuthError(error),
        }),

      requireSession: (headers) =>
        Effect.gen(function* () {
          const session = yield* Effect.tryPromise({
            try: () => authInstance.api.getSession({ headers }),
            catch: (error) => new AuthError(error),
          })

          if (!session) {
            return yield* Effect.fail(new AuthError('Unauthorized'))
          }

          return session
        }),
    })
  )
}
