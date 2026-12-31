/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { OrganizationEngine } from '@/application/ports/contracts/organization-engine'
import type { App } from '@/domain/models/app'

/** The sign-in library could not be built for this app. `cause` is the error. */
export class OrganizationEngineBuildError extends Data.TaggedError('OrganizationEngineBuildError')<{
  readonly cause: unknown
}> {}

/**
 * The organisation engine for code that holds an app's config rather than a
 * running server: the operator's command line. The routes are handed theirs by
 * the composition root. The implementation builds it on demand, so an app
 * without `auth:` never loads the sign-in library.
 */
export class ConfigOrganizationEngine extends Context.Service<
  ConfigOrganizationEngine,
  {
    readonly engineFor: (
      app: Readonly<App>
    ) => Effect.Effect<OrganizationEngine, OrganizationEngineBuildError>
  }
>()('ConfigOrganizationEngine') {}
