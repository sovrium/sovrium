/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/admin/users/:userId/export` — an administrator exports everything
 * the instance holds about one person, to answer her access request.
 *
 * The body is the person's own export (`GET /api/account/export`), unchanged
 * in shape and built by the same program (`exportPersonData`), with one
 * difference: the fields her read rules withhold from her are included, since
 * the instance holds them about her. A write-only value is still exported to
 * no one, and a row someone else authored is still not hers (S5).
 *
 * ─── WHO MAY CALL IT ────────────────────────────────────────────────────────
 *
 * Only an admin-equivalent caller. The `/api/admin/*` tier guard 404s a
 * stranger and a signed-in non-admin; this handler 404s the read-only console
 * tier too, a key naming one organisation (the copy gathers what the person did
 * in all of them) and an account id naming nobody — the same answer every time, so
 * the route confirms neither itself nor an account to whoever probes it (S1).
 * A person's own export stays on her account page.
 *
 * Every export answered writes one `user.data.exported` audit entry: the
 * administrator as actor, the person by her id.
 */

import { Effect } from 'effect'
import { administersWholeApp } from '@/application/use-cases/admin/whole-app-read'
import { recordUserDataExport } from '@/application/use-cases/auth/record-user-acts'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { accountExportResponseSchema } from '@/domain/models/api/auth/account/account'
import { exportPersonData } from '@/presentation/api/auth/person-data-export'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/** Nothing is withheld from an administrator's export but what is withheld from everyone. */
const WITHHOLDS_NOTHING = (): readonly string[] => []

/** `GET /api/admin/users/:userId/export`. */
function handleUserExport(c: Context, app: App): Promise<Response> | Response {
  const session = getSessionContext(c)
  if (session === undefined) return notFound(c)
  const userId = c.req.param('userId') ?? ''
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const role = yield* getUserRole(session.userId, app)
        if (!(yield* administersWholeApp(role, app))) return notFound(c)
        const outcome = yield* exportPersonData(app, userId, {
          reader: 'staff',
          withheldOf: WITHHOLDS_NOTHING,
        })
        if (outcome._tag === 'Unauthorized') return notFound(c)
        yield* recordUserDataExport({ adminId: session.userId, userId })
        return yield* respondWith(c, Effect.succeed(outcome.body), accountExportResponseSchema)
      })
    )
  )
}

/**
 * Chain the operator export of one person onto a Hono app — from the account
 * routes, whose export program it shares, though it answers under `/api/admin`.
 */
export function chainAdminUserExportRoutes<T extends Hono>(honoApp: T, app: App): T {
  return honoApp.get('/api/admin/users/:userId/export', (c) => handleUserExport(c, app)) as T
}
