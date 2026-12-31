/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { declaredBaseUrl } from '@/domain/models/process-env/server'

const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/

/**
 * The origin a loopback request was sent to, read from its `Host` — only when
 * `BASE_URL` is unset, and only for a loopback host.
 *
 * Without `BASE_URL` the server knows the port it ASKED for (`PORT=0` on a
 * development or test machine, where the socket is bound afterwards), not the
 * one the browser is on. The single sign-on redirect URI has to name the
 * address the browser actually uses, and on a loopback request that is its own
 * `Host`. (The passkey origin is not read here: a WebAuthn ceremony is checked
 * against the address the server bound, never one the request names.) A configured `BASE_URL` always
 * wins, so a deployment never derives anything from a header.
 */
export const loopbackRequestOrigin = (headers: Headers | undefined): string | undefined => {
  if (declaredBaseUrl(process.env) !== undefined) return undefined
  const host = headers?.get('host') ?? ''
  return LOOPBACK_HOST.test(host) ? `http://${host}` : undefined
}
