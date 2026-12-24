/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { isDesktopEnv } from './browser'
import { resolveTrustedProxyHops } from './proxy'
import { declaredBaseUrl } from './server'
import { resolveBindHost, SOVRIUM_LISTEN_UNIX_VAR } from './server-lifecycle'

type EnvRecord = Readonly<Record<string, string | undefined>>

/** The address the server actually listens on, when it is known. */
export interface BoundAddress {
  readonly bindHost?: string
  readonly listenUnix: string | undefined
}

/**
 * Whether the engine may answer the desktop app's `session_request` with a
 * session. Three things must hold (the `hello` of this spawn is the channel's
 * own condition, checked before a request is read at all):
 *
 * - the desktop marker (`SOVRIUM_INSTALL_METHOD=desktop`);
 * - a strictly local origin: no `BASE_URL` (not even a loopback one), no
 *   declared proxy (`TRUSTED_PROXY_HOPS`), a loopback bind, no Unix socket;
 * - when the server says where it listens (`bound`), that address too is a
 *   loopback one and not a Unix socket.
 *
 * Otherwise the request is answered `refused` and no session exists.
 */
export const isDesktopSessionArmed = (env: EnvRecord, bound?: BoundAddress): boolean =>
  isDesktopEnv(env) &&
  declaredBaseUrl(env) === undefined &&
  resolveTrustedProxyHops(env) === 0 &&
  (env[SOVRIUM_LISTEN_UNIX_VAR] ?? '').trim() === '' &&
  isLoopbackHostname(resolveBindHost(env).host) &&
  (bound === undefined ||
    (bound.listenUnix === undefined && isLoopbackHostname(bound.bindHost ?? 'localhost')))

/** A bound origin `http://<host>:<port>`, the host bracketed or not (`::1` comes unbracketed). */
const BOUND_ORIGIN = /^http:\/\/(\[[^\]]+\]|[^/]+):(\d{1,5})$/

/**
 * The literal loopback origin a server bound, as the desktop pane compares it:
 * `http://127.0.0.1:<port>` or `http://[::1]:<port>`. None for any other host,
 * the name `localhost` included: it names no single address, so a page on
 * it is not the pane's engine.
 */
export const literalLoopbackOrigin = (origin: string | undefined): string | undefined => {
  const match = origin === undefined ? undefined : (BOUND_ORIGIN.exec(origin) ?? undefined)
  if (match === undefined) return undefined
  const [, rawHost = '', port = ''] = match
  const host = rawHost.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  if (host === '127.0.0.1') return `http://127.0.0.1:${port}`
  if (host === '::1') return `http://[::1]:${port}`
  return undefined
}
