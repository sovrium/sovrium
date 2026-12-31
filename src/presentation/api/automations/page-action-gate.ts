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
 *   2. one of the pages that names it serves the caller that component, read
 *      for the same reader a visit to that page is (`page-press-reader.ts`):
 *      its `access` rule, its shared password, her signing session on a signing
 *      page, the forms it embeds, the tables and account lists she may read, a
 *      role she holds through an access grant;
 *   3. what the automation DECLARES about its starters holds for the caller's
 *      stored role, as on the direct trigger route: its `permissions.trigger`
 *      (where `all` admits a visitor) and the trigger's `requiredRole`. The
 *      implicit `admin` default does not apply here: the page's `access` rule is
 *      the author's grant, and the default would refuse every public-page button
 *      (`mayPressPageAutomation`).
 *
 * Every refusal is the caller's to answer exactly as an unknown name is
 * answered, so the road does not tell which names exist or what starts them.
 * What the gate admits still runs only while it is operationally on — the
 * `runPagePressedAutomation` use-case reads the pause and `enabled` flag.
 */

import { Effect } from 'effect'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  declaresItsStarters,
  mayPressPageAutomation,
} from '@/domain/models/app/automations/manual-trigger-role-service'
import {
  outputPathsNamedFor,
  pagesBindingAutomation,
  pressablePageAutomation,
  reachesControl,
  reachesUnjudgedBinding,
  type ManualAutomation,
} from '@/domain/models/app/pages/page-automation-binding-service'
import {
  pagePressReader,
  type PageSessionReadError,
  type PageSessionReader,
} from '@/presentation/api/middleware/page-press-reader'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { SigningSessionSeal } from '@/application/ports/services/signing-session-seal'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'
import type { OutputPath } from '@/domain/models/app/pages/answer-reference-service'
import type { Context } from 'hono'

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
  /**
   * Whether the control `id` is on a page as it is served to the caller
   * (`reachesControl`) — what a press that names a record needs to run. Asked
   * only for such a press.
   */
  readonly reachesControl: (id: string) => boolean
  /**
   * The values of the run's output the controls starting it name, on the pages
   * as they are served to the caller (`outputPathsNamedFor`). Asked only once a
   * run answered a caller who is not told its whole output.
   */
  readonly outputPathsNamed: () => readonly OutputPath[]
}

/**
 * What judging a press reads: the caller's roles, access grants and
 * organisation, and, for a request in a signing session, the signing page it
 * shows with the record and the document that page is drawn from.
 */
type PageActionServices =
  | AuthRepository
  | DataSourceRepository
  | OrganizationBoundary
  | SigningSessionSeal
  | SignatureRequestRepository
  | StorageService
  | TableRepository

/** The admission when a page press may run automation `name`, `undefined` otherwise. */
export const admitPageAction = (
  c: Context,
  app: App,
  name: string,
  getSession: PageSessionReader | undefined
): Effect.Effect<
  PageActionAdmission | undefined,
  AuthDatabaseError | PageSessionReadError,
  PageActionServices
> =>
  Effect.gen(function* () {
    const reader = yield* pagePressReader(c, app, {
      getSession,
      pagesHolding: () => pagesBindingAutomation(app, name),
    })
    const { session } = reader
    const automation = pressablePageAutomation(app, name, reader)
    if (automation === undefined) return undefined
    const admission: PageActionAdmission = {
      automation,
      userId: session?.userId,
      reachesUnjudged: () => reachesUnjudgedBinding(app, name, reader),
      reachesControl: (control) => reachesControl(app, { name, control }, reader),
      outputPathsNamed: () => outputPathsNamedFor(app, name, reader),
    }
    if (!declaresItsStarters(automation)) return admission
    // The role is read for the same caller the page rule was judged on.
    const role = session === undefined ? undefined : yield* getUserRole(session.userId, app)
    const held = yield* organizationRolesHeldBy(session?.userId)
    return mayPressPageAutomation(automation, app, role, held) ? admission : undefined
  })
