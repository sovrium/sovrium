/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isBehindDeclaredProxy } from '@/domain/kernel/url/request-base-url'
import { resolveTrustedProxyHops } from '@/domain/models/process-env/proxy'
import { isProduction } from './env'
import { isLoopbackHost, resolveBindHostname } from './security-posture'

/** The listener one server binds, as its boot resolved it. */
export interface ServerListener {
  /** The bind address it resolved; the environment's when absent. */
  readonly bindHost?: string
  /** The Unix socket it listens on instead of a port (`SOVRIUM_LISTEN_UNIX`), when it does. */
  readonly listenUnix: string | undefined
}

/**
 * Whether the server is a developer's own: not `NODE_ENV=production`, a
 * loopback origin with no reverse proxy declared in front of it
 * ({@link isStrictlyLocalOrigin}, read for this server's own bind address),
 * and no Unix socket for one to front, since a server a proxy publishes binds
 * loopback too. The one reading behind the developer-only routes and wallet
 * sign-in without `BASE_URL`.
 */
export const isDevelopersOwnServer = (listener: ServerListener): boolean =>
  !isProduction() &&
  isLoopbackHost(resolveBindHostname(listener.bindHost)) &&
  !isBehindDeclaredProxy(resolveTrustedProxyHops(process.env)) &&
  listener.listenUnix === undefined
