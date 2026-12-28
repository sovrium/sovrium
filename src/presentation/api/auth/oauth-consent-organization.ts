/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which organisation the consent screen speaks of, in an app serving several.
 *
 * The screen lists what the client may do in the organisation named beside
 * "Allow", so it is judged there, as the owner or the member the person is
 * there. Where she works at the moment only says which one is proposed first.
 * When she chooses another, the page asks this same address again, naming it in
 * {@link CONSENT_ORGANIZATION_HEADER}, and shows what that answer says: opening
 * the screen costs one organisation's judgement however many she belongs to,
 * and the signed query is never rewritten.
 */

import { Effect } from 'effect'
import { approvableOrganizations } from '@/application/use-cases/auth/program-approval'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** The organisation she has just chosen on the screen, by id. */
export const CONSENT_ORGANIZATION_HEADER = 'x-sovrium-consent-organization'

/**
 * Her organisations, the one she works in first, and the one the screen
 * describes: the one asked for, else the one she works in, else her only one,
 * else none until she chooses. Undefined in an app serving none. `'unknown'`
 * when the one asked for is not hers.
 */
export const consentOrganizationsOf = Effect.fn('auth.consent-organizations')(function* (
  app: App,
  session: SessionInfo,
  asked: string | undefined
) {
  const hers = yield* approvableOrganizations(app, session.userId)
  if (hers === undefined) return undefined
  const worksIn = session.standing?.kind === 'one' ? session.standing.id : undefined
  const ordered = [
    ...hers.filter(({ id }) => id === worksIn),
    ...hers.filter(({ id }) => id !== worksIn),
  ]
  if (asked !== undefined) {
    const named = hers.find(({ id }) => id === asked)
    return named === undefined ? ('unknown' as const) : { organizations: ordered, shown: named }
  }
  const [first] = ordered
  const proposed = first?.id === worksIn || ordered.length === 1 ? first : undefined
  return { organizations: ordered, shown: proposed }
})
