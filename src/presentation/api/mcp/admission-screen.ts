/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mcpHttpToolsMountedIn } from '@/domain/models/process-env/mcp-http-tools'
import {
  isMcpEndpointRequest,
  mcpAddressCounterOf,
} from '@/presentation/api/middleware/api-ip-ceiling'
import { resolvedMcpEnvOf } from './mount-env'
import { buildAddressRateRefusal, mcpAccountBudgetOf } from './rate-limit'
import { mcpBearerScreenerFor, type McpBearerScreener } from './request-gate'
import type { McpAuth } from './auth'
import type {
  ScreenedAdmission,
  ScreenedAdmissionVerdict,
} from '@/application/ports/contracts/screened-admission'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { Context, Hono } from 'hono'

/**
 * Where a request to the MCP endpoint waits in the instance's admission line,
 * wherever `MCP_MOUNT_PATH` mounts it and for every method it answers: by its
 * token, not by its header.
 *
 * - A token this server signed for the endpoint, inside its validity window:
 *   the reader's own action, and a write (never answered busy to let a read
 *   in). Held to its account's MCP budget here, ahead of the line: an account
 *   past it is refused at once, before it takes a place.
 * - Anything else (an API key, another bearer, none): with page loads, and a
 *   read. Counted against its address here, ahead of the line, so the excess
 *   of one address takes no place; the endpoint's own door then finds it
 *   counted and does not count it again.
 * - A token signed here but expired or not yet valid: with page loads, a read,
 *   uncounted (the endpoint answers it the sign-in challenge from memory).
 *
 * The token is screened as the endpoint's door screens it
 * (`request-gate.ts`): its signature against this server's own keys, reading
 * no account, no session and no token row. A refusal here therefore costs no
 * database read.
 */
const verdictOf = async (
  c: Context,
  screen: McpBearerScreener,
  countAddress: (c: Context) => number | undefined,
  accountRefusal: (c: Context, subject: string | undefined) => Response | undefined
): Promise<ScreenedAdmissionVerdict> => {
  const pageLoad: ScreenedAdmissionVerdict = { _tag: 'ranked', place: 'page-load', write: false }
  const counted = (): ScreenedAdmissionVerdict => {
    const retryAfter = countAddress(c)
    return retryAfter === undefined
      ? pageLoad
      : { _tag: 'refused', response: buildAddressRateRefusal(retryAfter) }
  }
  // An API key takes precedence over any bearer at the door: never a signed token.
  if ((c.req.header('x-api-key') ?? '') !== '') return counted()
  const screened = await screen(c)
  if (screened.kind === 'answered') return pageLoad
  if (screened.kind !== 'genuine') return counted()
  const refused = accountRefusal(c, screened.subject)
  return refused === undefined
    ? { _tag: 'ranked', place: 'own-action', write: true }
    : { _tag: 'refused', response: refused }
}

/**
 * The MCP endpoint's admission screen for the server `hono` belongs to, or
 * nothing when the endpoint is not served over HTTP. Built by the composition
 * root and handed to the admission line, which may not import presentation.
 */
export const mcpAdmissionScreenFor = (
  hono: Readonly<Hono>,
  env: ProcessEnvShape,
  auth: McpAuth | undefined
): ScreenedAdmission<Context> | undefined => {
  if (!mcpHttpToolsMountedIn(env)) return undefined
  const config = resolvedMcpEnvOf(env)
  const screen = mcpBearerScreenerFor(auth)
  const countAddress = mcpAddressCounterOf(hono, config.mountPath)
  const budget = mcpAccountBudgetOf({
    perMinute: config.rateLimitPerMinute,
    perDay: config.rateLimitPerDay,
  })
  return {
    // What the endpoint answers, as its door counts it; any other method at its
    // path is no MCP call and is ranked and counted as any other request.
    matches: (c) => isMcpEndpointRequest(c, config.mountPath),
    screen: (c) => verdictOf(c, screen, countAddress, budget.refusal),
  }
}
