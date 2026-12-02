/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The address a file-server connection is opened to: the outbound socket
 * judge (`judgeSocketAddress`, `infrastructure/egress/socket-address.ts`),
 * which every socket dial of the engine asks, read as the transfer steps read
 * it. FTP's data connections go to the same address: the adapter never follows
 * a passive reply to another host.
 */

import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { judgeSocketAddress } from '@/infrastructure/egress/socket-address'
import type { ResolveHost } from '@/infrastructure/egress/host-resolution'

/** The address to connect to, or a refusal (unresolvable, private, or refused). */
export type JudgedTransferAddress =
  { readonly kind: 'address'; readonly address: string } | { readonly kind: 'unreachable' }

/**
 * Judge `host` for a connection on `port`: the socket judge, its two refusals
 * read as one, since a transfer step reports them alike.
 */
export const judgeTransferAddress = async (
  host: string,
  port: number,
  resolve?: ResolveHost
): Promise<JudgedTransferAddress> => {
  const verdict = await judgeSocketAddress(host, port, resolve)
  return verdict.kind === 'address' ? verdict : { kind: 'unreachable' }
}

/** Whether a judged address is this machine: the only one clear-text FTP may reach. */
export const isLoopbackAddress = (address: string): boolean =>
  isLoopbackHostname(address.replace(/^::ffff:/i, '')) && address !== ''
