/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /device`: the page where a person approves the sign-in of the command
 * line, in an app declaring `auth.deviceAuthorization`, unless the app draws
 * its own there. Opening it answers nothing: the two answers are the routes of
 * the sign-in library (`/api/auth/device/approve`, `/deny` and `/decide`).
 */

import { Effect } from 'effect'
import { openDeviceRequest } from '@/application/use-cases/auth/open-device-request'
import {
  DEVICE_APPROVAL_PAGE,
  DEVICE_CODE_PARAM,
  deviceApprovalPath,
  drawsDeviceApproval,
} from '@/domain/models/app/auth/device-approval-page-service'
import { loginPageOf, signInRedirectPath } from '@/domain/models/app/auth/login-page-service'
import { landingAddress } from '@/domain/models/app/pages/page-opened-next-service'
import { authMiddleware } from '@/presentation/api/middleware/auth'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import {
  renderDeviceApprovalPage,
  type DeviceApprovalView,
} from '@/presentation/render/page/device-approval-page'
import { holdAuthTry } from './auth-route-utils'
import { KEPT_BY_NOBODY, enginePageHeaders, onThisSite } from './engine-page-headers'
import { accountAtPage } from './organization-caller'
import type { DeviceRequestEngine } from '@/application/ports/contracts/device-request-engine'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { Context, Hono } from 'hono'

/** The lookup of a code by the API, whose budget of tries the page draws on. */
const CODE_LOOKUP = '/api/auth/device'

/** What the route is built with. */
export interface DeviceApprovalRouteDeps {
  readonly authInstance: Readonly<ReturnType<typeof createAuthInstance>>
  readonly app: App
  /** Builds the calls over the instance; not called for an app that has no such page. */
  readonly engineOver: (
    auth: Readonly<ReturnType<typeof createAuthInstance>>
  ) => DeviceRequestEngine
}

/** The page, in one of its states: 200 whatever the code opens. */
const answerPage = (c: Context, app: App, view: DeviceApprovalView): Response => {
  const nonce = crypto.randomUUID()
  const html = renderDeviceApprovalPage(app, { view, nonce, now: new Date() })
  return c.html(html, 200, enginePageHeaders(nonce, app, "'self'"))
}

/** To the sign-in page, and back here with the same code. */
const askToSignIn = (c: Context, app: App, userCode: string | undefined): Response => {
  const signIn = signInRedirectPath(loginPageOf(app.auth), deviceApprovalPath(userCode))
  const response = c.redirect(onThisSite(signIn), 302)
  Object.entries(KEPT_BY_NOBODY).forEach(([name, value]) => response.headers.set(name, value))
  return response
}

const handlePage = async (
  c: Context,
  deps: DeviceApprovalRouteDeps,
  engine: DeviceRequestEngine
): Promise<Response> => {
  const { app } = deps
  const userCode = c.req.query(DEVICE_CODE_PARAM)?.trim() || undefined
  const userId = await accountAtPage(c, deps)
  if (userId === undefined) return askToSignIn(c, app, userCode)
  if (userCode === undefined) return answerPage(c, app, { kind: 'enter' })
  // Only a code that opens nothing for her spends a try: her own opens however often she loads it.
  const giveBack = holdAuthTry(CODE_LOOKUP, getRequestRateLimitKey(c), requestEnv(c))
  const asked = { userCode, userId, mayTake: giveBack !== undefined }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(openDeviceRequest(app, engine, asked), (opened) => {
        if (opened.kind !== 'gone') giveBack?.()
        return answerPage(
          c,
          app,
          opened.kind === 'nowhere'
            ? { kind: 'nowhere', goesTo: onThisSite(landingAddress(app)) }
            : opened
        )
      }).pipe(Effect.tapError(() => Effect.sync(() => giveBack?.())))
    )
  )
}

/**
 * Chain the page, for an app declaring `auth.deviceAuthorization` and no page
 * of its own at the path; `honoApp` is returned untouched for every other.
 */
export const chainDeviceApprovalRoutes = (
  honoApp: Readonly<Hono>,
  deps: DeviceApprovalRouteDeps
): Readonly<Hono> => {
  const { app, authInstance, engineOver } = deps
  if (!drawsDeviceApproval(app)) return honoApp
  const engine = engineOver(authInstance)
  return honoApp
    .use(DEVICE_APPROVAL_PAGE, authMiddleware(authInstance))
    .get(DEVICE_APPROVAL_PAGE, (c) => handlePage(c, deps, engine))
}
