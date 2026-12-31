/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ENDED_CONNECTION, type McpAuth, type McpAuthOutcome } from '@/presentation/api/mcp/auth'
import {
  buildAddressRateRefusal,
  mcpAccountBudgetOf,
  type McpAccountBudget,
  type McpRateLimitConfig,
} from '@/presentation/api/mcp/rate-limit'
import { mcpTokenExpectations } from '@/presentation/api/mcp/resource-server-options'
import { mcpAddressCounterOf } from '@/presentation/api/middleware/api-ip-ceiling'
import type { McpBearerScreen } from '@/infrastructure/auth/better-auth/mcp-token-screen'
import type { Context, Hono } from 'hono'

/**
 * The door of the MCP endpoint: who is counted against the per-address
 * ceiling, and when, before the credential check runs.
 *
 * Hosted assistants call from their vendor's few addresses, so the people
 * behind one address must not share one count. The order, for every method
 * the endpoint answers and every protocol revision it serves:
 *
 * 1. An API key, or no credential at all: counted against the address first,
 *    then checked, as on every other route.
 * 2. A bearer token is screened first, with no database read
 *    (`mcp-token-screen.ts`). One this server did not sign for this endpoint
 *    is counted against the address after the screen: past the ceiling it is
 *    refused for rate, within it it gets the sign-in challenge.
 * 3. One this server signed for this endpoint is never counted against the
 *    address and never refused for it: expired, it gets the challenge at once;
 *    found ended before, it gets the same challenge from memory. Otherwise it
 *    is held to the budget of the account its signature names (`rate-limit.ts`)
 *    BEFORE the full check, which reads the database, and spends that budget
 *    whatever the check answers: a token refused for a signed-out session, a
 *    ban or a network rule, and a `GET` or `DELETE`, spend it here; a served
 *    `POST` spends it in its handler, after its own budget check. So one
 *    genuine token, its holder's own included, can never send more reads than
 *    its account's budget allows.
 *
 * Every rate refusal here is the endpoint's JSON-RPC one, `429` with
 * `Retry-After`.
 */

/** Screen a request's bearer token without reading an account. */
export type McpBearerScreener = (c: Context) => Promise<McpBearerScreen>

/**
 * Each request's screen, so the admission line and the door screen its token
 * once between them. Keyed by the raw `Request`, which lives exactly as long
 * as the request, so nothing needs clearing.
 */
const screenedRequests = new WeakMap<Request, Promise<McpBearerScreen>>()

/**
 * The screener bound to the server's auth instance and the runtime's screen.
 * Without them (never once mounted: MCP requires auth) every token is
 * `unsure`, so it is counted and then refused by the full check.
 */
export const mcpBearerScreenerFor =
  (auth: McpAuth | undefined): McpBearerScreener =>
  async (c) => {
    if (auth === undefined) return { kind: 'unsure' }
    const known = screenedRequests.get(c.req.raw)
    if (known !== undefined) return known
    const screened = auth.tokens.screenMcpAccessToken(
      auth.instance,
      c.req.raw,
      mcpTokenExpectations(auth.tokens)
    )
    screenedRequests.set(c.req.raw, screened)
    return screened
  }

/** Count a request against its address; the seconds to wait when it is past the ceiling. */
type AddressCounter = (c: Context) => number | undefined

/** How many tokens found ended one mount remembers at most. */
const ENDED_TOKEN_CAPACITY = 10_000

/**
 * The genuine tokens whose connection was read and found ended, each until
 * its own expiry, so a client retrying a dead token costs no repeated read.
 *
 * Only a token this server signed (screened `genuine`) whose connection READ
 * said ended is remembered: that verdict is final for the token (a consent
 * given later never covers a token issued earlier), so the memory cannot
 * answer "ended" for a token that would stand. A read that failed is not
 * remembered. Keyed by a digest of the token, never the token. Bounded: past
 * its capacity the oldest entry goes first. One per mount, so one server's
 * verdicts never answer another's.
 */
export interface EndedTokenMemory {
  readonly holds: (token: string, nowSec: number) => boolean
  readonly remember: (token: string, expiresAtSec: number) => void
}

const digestOf = (token: string): string =>
  new Bun.CryptoHasher('sha256').update(token).digest('hex')

export const createEndedTokenMemory = (capacity = ENDED_TOKEN_CAPACITY): EndedTokenMemory => {
  const ended = new Map<string, number>()
  return {
    holds: (token, nowSec) => {
      const key = digestOf(token)
      const expiresAtSec = ended.get(key)
      if (expiresAtSec === undefined) return false
      if (expiresAtSec > nowSec) return true
      ended.delete(key)
      return false
    },
    remember: (token, expiresAtSec) => {
      const key = digestOf(token)
      ended.delete(key)
      if (ended.size >= capacity) {
        const oldest = ended.keys().next()
        if (oldest.done !== true) ended.delete(oldest.value)
      }
      ended.set(key, expiresAtSec)
    },
  }
}

/** What the gate needs, all bound to one mount. */
export interface McpRequestGateDeps {
  readonly authenticate: (c: Context) => Promise<McpAuthOutcome>
  readonly screen: McpBearerScreener
  readonly countAddress: AddressCounter
  readonly endedTokens: EndedTokenMemory
  readonly accountBudget: McpAccountBudget
  /** The answer to a token already found ended: the full check's challenge, read from nothing. */
  readonly endedAnswer: (c: Context) => Promise<Response>
}

/**
 * The ended-connection challenge, written by the runtime's challenge. A
 * `genuine` screen needs the runtime, so without one it is never asked; it
 * still answers the plain refusal rather than nothing.
 */
const endedConnectionAnswerFor =
  (auth: McpAuth | undefined) =>
  async (c: Context): Promise<Response> =>
    auth === undefined
      ? new Response(null, { status: 401 })
      : auth.tokens.mcpTokenChallenge(c.req.raw, mcpTokenExpectations(auth.tokens).audience, {
          description: ENDED_CONNECTION,
        })

/** Whether the request presents an API key, which takes precedence over any bearer. */
const presentsApiKey = (c: Context): boolean => (c.req.header('x-api-key') ?? '') !== ''

/**
 * A token signed here for this endpoint: never counted against its address;
 * held to and spending its account's budget; remembered once found ended.
 */
const genuineOutcome = async (
  c: Context,
  screened: Extract<McpBearerScreen, { readonly kind: 'genuine' }>,
  {
    authenticate,
    endedTokens,
    accountBudget,
    endedAnswer,
  }: Pick<McpRequestGateDeps, 'authenticate' | 'endedTokens' | 'accountBudget' | 'endedAnswer'>
): Promise<McpAuthOutcome> => {
  if (endedTokens.holds(screened.token, Math.floor(Date.now() / 1000))) {
    return { ok: false, response: await endedAnswer(c) }
  }
  const spent = accountBudget.refusal(c, screened.subject)
  if (spent !== undefined) return { ok: false, response: spent }
  const outcome = await authenticate(c)
  if (!outcome.ok && outcome.ended === true) {
    endedTokens.remember(screened.token, screened.expiresAtSec)
  }
  // A served POST is checked and spent by its handler; everything else here.
  if (!outcome.ok || c.req.method !== 'POST') accountBudget.spend(screened.subject)
  return outcome
}

/** The gate, a request in and a caller or a refusal out; see the module comment. */
export const createMcpRequestGate =
  (deps: McpRequestGateDeps) =>
  async (c: Context): Promise<McpAuthOutcome> => {
    const { authenticate, screen, countAddress } = deps
    const refusedAtAddress = (): McpAuthOutcome | undefined => {
      const retryAfter = countAddress(c)
      return retryAfter === undefined
        ? undefined
        : { ok: false, response: buildAddressRateRefusal(retryAfter) }
    }
    if (presentsApiKey(c)) return refusedAtAddress() ?? authenticate(c)
    const screened = await screen(c)
    switch (screened.kind) {
      case 'foreign':
        return refusedAtAddress() ?? { ok: false, response: screened.response }
      case 'answered':
        return { ok: false, response: screened.response }
      case 'genuine':
        return genuineOutcome(c, screened, deps)
      case 'absent':
      case 'unsure':
        return refusedAtAddress() ?? authenticate(c)
    }
  }

/**
 * The door of one mount: the gate over the full credential check, bound to
 * the server's per-address ceiling, the accounts' MCP budgets at the mount's
 * limits, its auth instance and a fresh memory.
 */
export const mcpDoorFor = (
  hono: Readonly<Hono>,
  mount: { readonly path: string; readonly limits: Readonly<McpRateLimitConfig> },
  authenticate: (c: Context) => Promise<McpAuthOutcome>,
  auth: McpAuth | undefined
): ((c: Context) => Promise<McpAuthOutcome>) =>
  createMcpRequestGate({
    authenticate,
    screen: mcpBearerScreenerFor(auth),
    countAddress: mcpAddressCounterOf(hono, mount.path),
    endedTokens: createEndedTokenMemory(),
    accountBudget: mcpAccountBudgetOf(mount.limits),
    endedAnswer: endedConnectionAnswerFor(auth),
  })
