/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import {
  ConfigOrganizationEngine,
  OrganizationEngineBuildError,
} from '@/application/ports/services/config-organization-engine'
import { Database } from '@/infrastructure/database/drizzle/layer'

/**
 * Live `ConfigOrganizationEngine`: the sign-in library built from the app's
 * auth config, on demand. Loaded lazily and annotated for the reasons
 * `ConfigInvitationIssuerLive` gives.
 */
export const ConfigOrganizationEngineLive: Layer.Layer<ConfigOrganizationEngine, never, Database> =
  Layer.effect(
    ConfigOrganizationEngine,
    Effect.map(Database, (database) =>
      ConfigOrganizationEngine.of({
        engineFor: (app) =>
          Effect.tryPromise({
            try: async () => {
              const [{ createAuthInstance }, { createOrganizationEngine }, policies] =
                await Promise.all([
                  import('./auth'),
                  import('./organization-engine'),
                  import('@/infrastructure/server/auth-hook-policies'),
                ])
              return createOrganizationEngine(
                createAuthInstance(app.auth, {
                  policies: policies.makeAuthHookPolicies(database),
                  appMeta: app,
                  database,
                })
              )
            },
            catch: (cause) => new OrganizationEngineBuildError({ cause }),
          }).pipe(Effect.withSpan('auth.organization-engine-from-config')),
      })
    )
  )
