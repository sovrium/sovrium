/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import {
  SELF_DISPATCH_ENV_KEY,
  type SelfDispatchMark,
} from '@/application/ports/services/app-self-dispatch'
import { isForwardingHeaderName } from '@/domain/kernel/url/client-ip'
import { resolveTrustedClientIpHeader } from '@/domain/models/process-env/proxy'

/**
 * The request handler a server serves, for a request the app makes to its own
 * origin (`AppSelfDispatch`).
 *
 * Each server holds its own {@link SelfRequestSlot} in its state
 * (`ServerState`): the listener installs the Hono app it binds — and every
 * `--watch` swap installs the new one — so an in-process request meets exactly
 * the handler, and every middleware, an outside request meets. The slot is
 * emptied when the server's runtime is released, so a stopped server answers
 * that it serves nothing, and two servers in one process each answer their own
 * requests. A runtime that binds no listener installs none, and nothing is
 * dispatched in process there.
 */

type RequestHandler = (request: Request, env: unknown) => Response | Promise<Response>

/** A handler a listener serves. */
export interface InstalledHandler {
  readonly fetch: RequestHandler
  /** The body cap `Bun.serve` applies to an outside request, applied here too. */
  readonly maxRequestBodySize: number
}

/** Where one server's handler is installed: empty until it binds, and again once it stops. */
export interface SelfRequestSlot {
  installed: InstalledHandler | undefined
}

/** An empty slot, as a server starts with. */
export const makeSelfRequestSlot = (): SelfRequestSlot => ({ installed: undefined })

/** Hand the server's in-process dispatch the handler its listener serves. The last installation wins. */
export const installSelfRequestHandler = (
  slot: SelfRequestSlot,
  handler: InstalledHandler
): void => {
  slot.installed = handler
}

/** Empty the slot: the server serves no requests any more. */
export const uninstallSelfRequestHandler = (slot: SelfRequestSlot): void => {
  slot.installed = undefined
}

/** Whether a handler is installed: the server serves requests. */
export const hasSelfRequestHandler = (slot: SelfRequestSlot): boolean =>
  slot.installed !== undefined

/**
 * Headers no in-process request carries, whoever set them: a forwarding header
 * (the names come from the client-address rule, the named header included)
 * would be believed as the client's address or host by a deployment that
 * declares proxies, and the request came through none.
 */
const withoutForwarding = (headers: HeadersInit | undefined): Headers => {
  const named = resolveTrustedClientIpHeader(process.env)
  return new Headers(
    [...new Headers(headers).entries()].filter(([name]) => !isForwardingHeaderName(name, named))
  )
}

const tooLarge = (): Response =>
  new Response('Payload Too Large', { status: 413, headers: { 'Content-Type': 'text/plain' } })

/**
 * The mark of the in-process call being answered, for the code a request
 * reaches without its handler's `env`: the Better Auth hooks, which start the
 * app's `auth` automations. Each call runs in its own scope, so two calls
 * answered at once never read each other's mark, and a scope is closed once
 * its call has answered, so work that outlives the call (a hook fired later, a
 * background fiber) reads nothing: what a fiber needs is passed in its input.
 */
interface MarkScope {
  readonly mark: SelfDispatchMark
  open: boolean
}

const markScope = new AsyncLocalStorage<MarkScope>()

/**
 * The mark of the in-process call this code is answering, or `undefined` for
 * a request that came from outside, and for anything running after the call
 * that set it has answered.
 */
export const selfRequestMarkInScope = (): SelfDispatchMark | undefined => {
  const scope = markScope.getStore()
  return scope?.open === true ? scope.mark : undefined
}

const answerInScope = async (
  handler: InstalledHandler,
  request: Request,
  mark: SelfDispatchMark
): Promise<Response> => {
  const scope: MarkScope = { mark, open: true }
  try {
    return await markScope.run(scope, () =>
      handler.fetch(request, { [SELF_DISPATCH_ENV_KEY]: mark })
    )
  } finally {
    scope.open = false
  }
}

/**
 * Answer `init` sent to `url` with the handler installed in `slot`, as one more request
 * reaching the app: no session or client address of anyone's, no forwarding
 * header, the body held to the listener's cap, and the mark (call depth,
 * calling run, write-only ledger) on the handler's `env`, never a header, and
 * in scope for the hooks the call reaches ({@link selfRequestMarkInScope}).
 */
export const sendToSelf = async (
  slot: SelfRequestSlot,
  url: URL,
  init: RequestInit,
  mark: SelfDispatchMark
): Promise<Response> => {
  const handler = slot.installed
  if (handler === undefined) throw new Error('this server serves no requests')
  const request = new Request(url, { ...init, headers: withoutForwarding(init.headers) })
  if (request.body !== null) {
    const body = await request.arrayBuffer()
    if (body.byteLength > handler.maxRequestBodySize) return tooLarge()
    return answerInScope(handler, new Request(request, { body }), mark)
  }
  return answerInScope(handler, request, mark)
}
