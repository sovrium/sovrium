/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who may run an automation through `POST /api/automations/:name/form-action`
 * — the road a page button, an alert-dialog confirm and a data form with
 * `action: { type: automation }` post to.
 *
 * The road is mounted without a session gate, because a button on a public page
 * is its whole reason to exist. Finding an automation by name alone would run an
 * admin-only manual automation without its `requiredRole`, a schedule or a
 * record automation on demand, a webhook automation on a body its signature
 * check never saw. So it admits an automation only when all of these hold:
 *
 *   1. its trigger is `manual`, and some page component names it
 *      (`pressablePageAutomation`);
 *   2. one of the pages that names it admits the caller under its `access`
 *      rule, judged on the same session a visit to that page is judged on;
 *   3. a `requiredRole` the trigger DECLARES holds for the caller's stored
 *      role, as on the direct trigger route. The implicit `admin` default does
 *      not apply here: the page's `access` rule is the author's grant, and the
 *      default would refuse every public-page button.
 *
 * Every refusal is the caller's to answer exactly as an unknown name is
 * answered, so the road does not tell which names exist or what starts them.
 * What the gate admits still runs only while it is operationally on — the
 * `runPagePressedAutomation` use-case reads the pause and `enabled` flag.
 */

import { Data, Effect } from 'effect'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { mayRunManualAutomation } from '@/domain/models/app/automations/manual-trigger-role-service'
import { triggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import {
  pressablePageAutomation,
  reachesUnjudgedBinding,
  type ManualAutomation,
} from '@/domain/models/app/pages/page-automation-binding-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/** The router's own session reader — the one `checkPageAccess` is fed at render. */
export type PageSessionResolver = (headers: Headers) => Promise<SessionInfo | undefined>

/**
 * What the gate admitted: the automation, and the id of the caller it judged —
 * the same session the page's `access` rule was read on, so the presser the run
 * records is the person the page let through. `undefined` for a visitor.
 */
export interface PageActionAdmission {
  readonly automation: ManualAutomation
  readonly userId: string | undefined
  /**
   * Whether the caller can reach a binding of the automation the server does
   * not judge on a record (`reachesUnjudgedBinding`) — what a press that names
   * no record needs to run. Asked only for such a press.
   */
  readonly reachesUnjudged: () => boolean
}

/** The router's session reader did not answer. */
class PageSessionReadError extends Data.TaggedError('PageSessionReadError')<{
  readonly cause: unknown
}> {}

/** The caller the page rule is judged on, through the router's own session reader. */
const readPageSession = (c: Context, getSession: PageSessionResolver | undefined) =>
  getSession === undefined
    ? Effect.undefined
    : Effect.tryPromise({
        try: () => getSession(c.req.raw.headers),
        catch: (cause) => new PageSessionReadError({ cause }),
      })

/** The admission when a page press may run automation `name`, `undefined` otherwise. */
export const admitPageAction = (
  c: Context,
  app: App,
  name: string,
  getSession: PageSessionResolver | undefined
) =>
  Effect.gen(function* () {
    const session = yield* readPageSession(c, getSession)
    const automation = pressablePageAutomation(app, name, session)
    if (automation === undefined) return undefined
    const admission: PageActionAdmission = {
      automation,
      userId: session?.userId,
      reachesUnjudged: () => reachesUnjudgedBinding(app, name, session),
    }
    if (triggerOfType(automation, 'manual')?.requiredRole === undefined) return admission
    // The declared role is read for the same caller the page rule was judged on.
    const role = session === undefined ? undefined : yield* getUserRole(session.userId, app)
    const held = yield* organizationRolesHeldBy(session?.userId)
    return mayRunManualAutomation(automation, app, role, held) ? admission : undefined
  })
