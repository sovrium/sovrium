/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The origin a printed QR code may encode. A code is printed, so it must name
 * an address people reach: the instance's `BASE_URL`, else the address the
 * server bound. A server bound to every address (`0.0.0.0`, `::`) with no
 * `BASE_URL` has no such address to give: `http://0.0.0.0:3000` opens nowhere,
 * and that is found out on paper. Such an origin draws no code.
 */

/** The hosts a server listening on every interface reports as its own. */
const WILDCARD_HOSTS: ReadonlySet<string> = new Set(['0.0.0.0', '[::]', '::', ''])

/**
 * `origin` when a printed code may encode it, else `undefined`: an origin
 * whose host is a wildcard address, or one that is not an address at all.
 */
export const printableQrOrigin = (origin: string): string | undefined => {
  if (!URL.canParse(origin)) return undefined
  const { hostname } = new URL(origin)
  return WILDCARD_HOSTS.has(hostname) ? undefined : origin
}
