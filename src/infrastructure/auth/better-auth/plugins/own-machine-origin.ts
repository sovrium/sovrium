/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where wallet sign-in answers without `BASE_URL`: only in a development
 * session the operator started on purpose, on her own machine.
 *
 * Without `BASE_URL`, a server cannot tell the developer from a relay on the
 * same machine that adds no header, nor a Unix-socket listener from the proxy
 * it exists for, so the routes answer only when all three hold:
 *
 *  1. dev mode is on (`SOVRIUM_DEV_MODE`, which `sovrium dev` and the template
 *     preview set), read by `isDevModeEnabled`; `NODE_ENV` alone decides nothing;
 *  2. the server is a developer's own (`isDevelopersOwnServer`, the reading of
 *     the developer-only routes), judged for the listener of the server this
 *     instance serves: not `NODE_ENV=production`, a loopback bind, no
 *     `TRUSTED_PROXY_HOPS`, no Unix socket;
 *  3. the request was made there: its `Host` is `localhost`, `127.0.0.1` or
 *     `[::1]`, and it carries no forwarding header (`isForwardingHeaderName`).
 *
 * The host then gives the origin's port, which a `PORT=0` boot learns only
 * once bound. Wallet sign-in's own reading: the single sign-on redirect keeps
 * `loopbackRequestOrigin` (`loopback-origin.ts`), and the passkey origin is the
 * bound address itself (`passkey.ts`).
 */

import { isForwardingHeaderName } from '@/domain/kernel/url/client-ip'
import { isDevModeEnabled, parseDevNoticeEnvConfig } from '@/domain/models/process-env/dev-notice'
import {
  isDevelopersOwnServer,
  type ServerListener,
} from '@/infrastructure/process/developer-server'

/** The three forms of a request made on this machine, with or without a port. */
const OWN_MACHINE_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/

/** Whether a proxy says it relayed the request: any forwarding header, by the engine's one rule. */
const isRelayed = (headers: Headers | undefined): boolean =>
  [...(headers?.keys() ?? [])].some((name) => isForwardingHeaderName(name, undefined))

/**
 * Whether wallet sign-in may answer without `BASE_URL` on the server whose
 * listener this is (conditions 1 and 2); `false` for an instance serving no HTTP.
 */
export const walletServesWithoutBaseUrl = (listener: ServerListener | undefined): boolean =>
  listener !== undefined &&
  isDevModeEnabled(parseDevNoticeEnvConfig(process.env)) &&
  isDevelopersOwnServer(listener)

/**
 * The origin wallet sign-in serves without `BASE_URL`, or `undefined` when it
 * serves none: the three conditions above, for this request on this server.
 */
export const ownMachineOrigin = (
  headers: Headers | undefined,
  listener: ServerListener | undefined
): string | undefined => {
  if (!walletServesWithoutBaseUrl(listener) || isRelayed(headers)) return undefined
  const host = headers?.get('host') ?? ''
  return OWN_MACHINE_HOST.test(host) ? `http://${host}` : undefined
}
