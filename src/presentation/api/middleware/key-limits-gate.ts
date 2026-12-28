/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An API key's records and automations limits, held on every route that takes
 * its session from `authMiddleware`, where the key's access and surfaces are
 * (`withKeyScope`): the key is made known to the programs the request runs, so
 * their reads and writes keep to its records, and a request asking for anything
 * outside its limits answers 404 before its route runs.
 *
 * A key with neither limit is only made known: no statement runs for it.
 */

import { limitedKeyMayAsk } from '@/application/use-cases/tables/limited-key-request'
import {
  createRecordRequestSchema,
  updateRecordRequestSchema,
} from '@/domain/models/api/tables/records'
import {
  hasReachLimits,
  limitedKeyRequest,
  type LimitedKeyRequest,
} from '@/domain/models/app/auth/api-key-limits-service'
import { requestedAutomation } from '@/domain/models/app/automations/requested-automation-service'
import { publishPresentedKey, runDomainPromise } from '@/infrastructure/logging/request-effect'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { toErrorResponse } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { Context, MiddlewareHandler } from 'hono'

const SERVED_APP_VAR = 'servedApp'

/** Tell the requests that follow which app they are served by, for a key's limits to be read against. */
export const servesApp =
  (app: App): MiddlewareHandler =>
  async (c, next) => {
    c.set(SERVED_APP_VAR, app)
    await next()
  }

type Fields = Readonly<Record<string, unknown>>

/**
 * What the request's body writes, read as the route reads it; nothing when it
 * writes nothing or cannot be read, which the route itself refuses.
 */
const writtenFields = async (c: Context, asked: LimitedKeyRequest): Promise<Fields> => {
  if (asked.kind !== 'add' && !(asked.kind === 'record' && c.req.method === 'PATCH')) return {}
  // The body stays readable for the route: Hono keeps what it parsed.
  const read =
    asked.kind === 'add'
      ? await validateRequest(c, createRecordRequestSchema)
      : await validateRequest(c, updateRecordRequestSchema)
  return read.success ? read.data.fields : {}
}

/** The refusal a limited key's request earns, or `undefined` when it may go on. */
export const keyLimitsRefusal = async (
  c: Context,
  session: UserSession | undefined
): Promise<Response | undefined> => {
  const scope = session?.apiKeyScope
  if (session === undefined || scope === undefined) return undefined
  const { id, userId, apiKeyName } = session
  publishPresentedKey(c, { id, name: apiKeyName ?? null, userId, scope })
  if (!hasReachLimits(scope)) return undefined
  const app = c.get(SERVED_APP_VAR) as App | undefined
  if (app === undefined) return notFound(c, 'Resource not found')
  const { method, path } = c.req
  const asked = limitedKeyRequest(scope, {
    method,
    path,
    starts: requestedAutomation(app, path),
  })
  if (asked.kind === 'open') return undefined
  try {
    const fields = await writtenFields(c, asked)
    const goesOn = await runDomainPromise(c, limitedKeyMayAsk(app, asked, fields))
    return goesOn ? undefined : notFound(c, 'Resource not found')
  } catch (error) {
    return toErrorResponse(c, error)
  }
}
