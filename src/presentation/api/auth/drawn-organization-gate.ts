/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page drawn in one customer organisation sends is never filed in
 * another (`auth.organizations`).
 *
 * A person works in one organisation at a time, and may switch in another tab
 * while a page of the first is still open. What that page then sends would be
 * filed where she works now, with another customer. So each page names the
 * organisation it was drawn in on what it sends (`middleware/session-mark.ts`,
 * `render/scripts/drawn-page-script.ts`), and a request that changes something
 * is answered 409 when she works in another one, or in none any more: nothing
 * runs, and the answer names the one she works in, and the one the page was
 * drawn in while she belongs to it, for the page to show beside what she typed. A
 * form posted by a browser that ran no script names its page in a field
 * instead, judged where its body is read (`api/forms/drawn-page-post.ts`).
 *
 * Not judged: a request naming no page (a key, a connected client, a call made
 * by hand), a read, what files nothing in an organisation (the console), and
 * the organisation routes themselves, by which she moves from one to another.
 */

import { organizationsOfDrawnPage } from '@/application/use-cases/auth/active-organization'
import { isKeySession, isReadOnlyRequest } from '@/domain/models/app/auth/api-key-scope-service'
import { servedAppOf } from '@/infrastructure/logging/request-effect'
import { drawnInAnotherOrganization } from '@/presentation/api/middleware/drawn-organization'
import { answerOrganizationChanged } from '@/presentation/api/runtime/organization-changed'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { Context } from 'hono'

/** The routes a person opens, chooses, leaves and closes her organisations by. */
const ORGANIZATION_ROUTES = /^\/api\/organizations(?:\/|$)/

/** The 409 of a request sent from a page drawn in another organisation, or `undefined`. */
export const drawnOrganizationRefusal = async (
  c: Context,
  session: UserSession | undefined
): Promise<Response | undefined> => {
  const app = servedAppOf(c)?.app
  if (app === undefined || session === undefined || isKeySession(session)) return undefined
  const drawnIn = drawnInAnotherOrganization(c)
  if (drawnIn === undefined) return undefined
  if (isReadOnlyRequest(c.req.method, c.req.path) || ORGANIZATION_ROUTES.test(c.req.path)) {
    return undefined
  }
  return answerOrganizationChanged(c, app, organizationsOfDrawnPage(app, session, drawnIn))
}
