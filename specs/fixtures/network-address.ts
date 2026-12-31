/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createConnection } from 'node:net'
import { networkInterfaces } from 'node:os'

/**
 * A non-loopback IPv4 address of this machine that a client here can actually
 * reach a local server on, for the specs that need a SECOND client address
 * beside 127.0.0.1 (a server bound to `0.0.0.0`, dialled once over the
 * loopback and once over a network address).
 *
 * "The first non-internal IPv4 address" is not enough. A firewall on the machine, a CI
 * runner's for one, may silently DROP a connect to the machine's own public address:
 * the dial hangs, it is not refused, and a spec waiting on it runs into its test
 * timeout. So every candidate is probed with a bounded TCP connect, in interface order,
 * and the first that answers is returned. That may be a Docker bridge address on a
 * server and the Wi-Fi address on a laptop.
 */

/** How long one candidate may take to accept before it counts as unreachable. */
const PROBE_TIMEOUT_MS = 1500

export interface NetworkAddressProbe {
  /** The first candidate that accepted a connection, or `undefined`. */
  readonly address: string | undefined
  /** Every candidate tried, with what happened, for the failure message. */
  readonly tried: readonly string[]
}

/** The machine's non-internal IPv4 addresses, in interface order. */
export const networkAddressCandidates = (): readonly string[] =>
  Object.values(networkInterfaces())
    .flat()
    .filter((entry) => entry !== undefined && entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry!.address)

const probe = (host: string, port: number): Promise<string | undefined> =>
  new Promise((resolve) => {
    const socket = createConnection({ host, port })
    const done = (outcome: string | undefined): void => {
      clearTimeout(timer)
      socket.destroy()
      resolve(outcome)
    }
    const timer = setTimeout(
      () => done(`no answer in ${String(PROBE_TIMEOUT_MS)} ms`),
      PROBE_TIMEOUT_MS
    )
    socket.once('connect', () => done(undefined))
    socket.once('error', (error) => done(error.message))
  })

/** The first reachable non-loopback IPv4 address for a server on `port`. */
export const reachableNetworkAddress = async (port: number): Promise<NetworkAddressProbe> => {
  const tried: string[] = []
  for (const candidate of networkAddressCandidates()) {
    const failure = await probe(candidate, port)
    if (failure === undefined) return { address: candidate, tried: [...tried, candidate] }
    tried.push(`${candidate} (${failure})`)
  }
  return { address: undefined, tried }
}
