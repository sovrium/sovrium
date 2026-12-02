/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readNetworkRange, type NetworkRange } from '@/domain/kernel/url/network-range'

/**
 * `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`: the networks the operator console answers.
 * Every `/_admin` request, its sign-in page included, from any other address is
 * answered 404, before a session is read. The entries are read by the same
 * reader as `auth.networkAccess`. Pure: the value is a parameter.
 */

/** The variable that limits the operator console to listed networks. */
export const CONSOLE_ALLOWED_NETWORKS_VAR = 'SOVRIUM_CONSOLE_ALLOWED_NETWORKS'

type ConsoleNetworksReading =
  | { readonly ok: true; readonly ranges: readonly NetworkRange[] | undefined }
  | { readonly ok: false; readonly refusal: string }

/**
 * Read `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`: a comma-separated list of addresses
 * and ranges. Unset or empty, the console is not limited; a value made of
 * separators only, or any entry that is not a range, refuses to start, naming
 * the entry.
 */
export const parseConsoleAllowedNetworks = (raw: string | undefined): ConsoleNetworksReading => {
  if (raw === undefined || raw === '') return { ok: true, ranges: undefined }
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (entries.length === 0) {
    return {
      ok: false,
      refusal: `${CONSOLE_ALLOWED_NETWORKS_VAR} lists no network, so the console would answer nobody; list addresses or CIDR ranges, or unset it.`,
    }
  }
  const read = entries.map((entry) => ({ entry, reading: readNetworkRange(entry) }))
  const refused = read.find(({ reading }) => !reading.ok)
  if (refused !== undefined && !refused.reading.ok) {
    return {
      ok: false,
      refusal: `${CONSOLE_ALLOWED_NETWORKS_VAR}: "${refused.entry}" is not accepted (${refused.reading.why}); list IPv4 or IPv6 addresses and CIDR ranges such as 203.0.113.0/24.`,
    }
  }
  return { ok: true, ranges: read.flatMap(({ reading }) => (reading.ok ? [reading.range] : [])) }
}
