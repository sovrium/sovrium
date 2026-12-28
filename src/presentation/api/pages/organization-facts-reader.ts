/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { organizationApiKeysOfPageReader } from '@/application/use-cases/auth/organization-api-keys'
import { organizationPeopleOfPageReader } from '@/application/use-cases/auth/organization-members'
import { organizationSettingsOfPageReader } from '@/application/use-cases/auth/organization-settings'
import { organizationsOfPageReader } from '@/application/use-cases/auth/organizations-of-page-reader'
import { logError } from '@/infrastructure/logging/logger'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import type {
  OrganizationFacts,
  ReadOrganizationFacts,
} from '@/application/ports/contracts/organization-facts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Effect } from 'effect'
import type { Context } from 'hono'

/** Reads what one organisation block is drawn from, or `undefined`: nothing is drawn. */
type Ask<T> = (app: App, session: SessionInfo | undefined) => Promise<T | undefined>

/**
 * What the organisation blocks of a page are drawn from, read on this request's
 * services and as its reader: each once per request, whatever the page draws it
 * in (a page sent in sections draws several documents). An API key is answered
 * none of them. A read that fails is logged and draws no block: the rest of the
 * page stands.
 */
export const organizationFactsReader = (c: Context): ReadOrganizationFacts => {
  const once = <T, E>(
    read: (
      app: App,
      session: SessionInfo | undefined
    ) => Effect.Effect<T | undefined, E, RequestServices>
  ): Ask<T> => {
    let held: Promise<T | undefined> | undefined
    const ask: Ask<T> = async (app, session) => {
      const answer = await runOnRequest(c, read(app, session))
      if (answer._tag === 'Success') return answer.success
      logError('[pages] the organisation of this reader could not be read', answer.failure)
      return undefined
    }
    return (app, session) => (held ??= ask(app, session))
  }
  const read: { readonly [K in keyof OrganizationFacts]: Ask<OrganizationFacts[K]> } = {
    own: once(organizationsOfPageReader),
    people: once(organizationPeopleOfPageReader),
    settings: once(organizationSettingsOfPageReader),
    apiKeys: once(organizationApiKeysOfPageReader),
  }
  return (what, app, session) => read[what](app, session)
}
