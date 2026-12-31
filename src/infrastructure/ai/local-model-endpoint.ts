/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a local model's address may be sent the person's words: before its
 * first chat request, the desktop builder asks the server its version
 * (`GET /api/version`), and on macOS and Linux checks that the process
 * listening on that port belongs to the person's own operating-system
 * user. Another user's listener on the same port (a planted server waiting for
 * the real one to be off) is never sent anything.
 *
 * The owner is read from the operating system, never from the server:
 * `/usr/sbin/lsof` on macOS, `/proc/net/tcp` and `/proc/net/tcp6` on Linux, with
 * the address each socket is bound to: every address a connection may reach
 * must be served by a socket of this user's. Elsewhere the check
 * is not made, the verdict says so (`unchecked`), and the builder refuses the
 * address as it refuses another user's: nothing is sent to an owner it cannot name. When the system shows nobody on the
 * port, whether something listens there is learned by opening a connection
 * and closing it at once, sending nothing: a listener this user cannot see is
 * another user's.
 */

import { Data, Effect } from 'effect'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { withFetchTimeout } from '@/infrastructure/egress/with-fetch-timeout'
import { logWarning } from '@/infrastructure/logging/logger'

/** The local model server, or the system's socket table, could not be read. */
class LocalModelUnreachable extends Data.TaggedError('LocalModelUnreachable')<{
  readonly cause: unknown
}> {}

/** How long the version check may take before the server counts as not answering. */
const VERSION_TIMEOUT_MS = 3000

/** Who listens on a port: this user, someone else, nobody, or not known on this system. */
export type ListenerOwner = 'mine' | 'other' | 'none' | 'unchecked'

/** A socket listening on the port: its owner, and the address it is bound to (`*`: every one). */
export interface Listener {
  readonly uid: number
  readonly address: string
}

/** The verdict over the owners of every socket listening on the port. */
export const listenerVerdict = (uids: readonly number[], me: number): ListenerOwner => {
  if (uids.length === 0) return 'none'
  return uids.every((uid) => uid === me) ? 'mine' : 'other'
}

/** An IP address in one spelling, whatever spelling the system or the person used. */
export const canonicalAddress = (text: string): string => {
  const bare = text.replace(/^\[|\]$/g, '')
  if (bare === '*') return bare
  const parsed = bare.includes(':') ? parseUrl(`http://[${bare}]`) : parseUrl(`http://${bare}`)
  return parsed === undefined ? bare : parsed.hostname.replace(/^\[|\]$/g, '')
}

/**
 * The bound addresses whose listener answers a connection made to `host`: the
 * address itself, its family's wildcard, and for IPv4 the forms an IPv6 socket
 * serves it through. A listener on another address never vouches for it.
 */
const servingAddresses = (host: string): readonly string[] =>
  host.includes(':') ? [host, '::'] : [host, '0.0.0.0', canonicalAddress(`::ffff:${host}`), '::']

/**
 * The verdict for a connection to any of `hosts` on the port: every socket
 * listening on the port must be this user's, and each host must be served by
 * one of them, since a host no visible socket serves may be answered by one
 * this user cannot see. Nobody on the port at all is `none`.
 */
export const listenersVerdict = (
  listeners: readonly Listener[],
  hosts: readonly string[],
  me: number
): ListenerOwner => {
  const onPort = listenerVerdict(
    listeners.map((listener) => listener.uid),
    me
  )
  if (onPort !== 'mine') return onPort
  const served = hosts.every((host) => {
    const serving = servingAddresses(canonicalAddress(host))
    return listeners.some(
      (listener) => listener.address === '*' || serving.includes(listener.address)
    )
  })
  return served ? 'mine' : 'other'
}

/**
 * The sockets `lsof -Fun` printed: `u<uid>` once per process, `n<address>:<port>`
 * once per socket. A socket whose owner lsof did not name counts as another's.
 */
export const listenersFromLsof = (output: string): readonly Listener[] =>
  output
    .split('\n')
    .map((line) => line.trim())
    .reduce<{ readonly uid: number; readonly listeners: readonly Listener[] }>(
      (seen, line) => {
        if (line.startsWith('p')) return { ...seen, uid: -1 }
        if (/^u\d+$/.test(line)) return { ...seen, uid: Number(line.slice(1)) }
        const at = line.lastIndexOf(':')
        if (!line.startsWith('n') || at < 0) return seen
        const address = canonicalAddress(line.slice(1, at))
        return { ...seen, listeners: [...seen.listeners, { uid: seen.uid, address }] }
      },
      { uid: -1, listeners: [] }
    ).listeners

/** An address as `/proc/net/tcp{,6}` spells it: each 32-bit word in little-endian hex. */
export const addressFromProcHex = (hex: string): string => {
  const bytes = (hex.match(/.{8}/g) ?? []).flatMap((word) => (word.match(/../g) ?? []).toReversed())
  if (bytes.length === 4) return bytes.map((byte) => String(parseInt(byte, 16))).join('.')
  const groups = Array.from({ length: 8 }, (_, index) => bytes.slice(index * 2, index * 2 + 2))
  return canonicalAddress(groups.map((group) => group.join('')).join(':'))
}

/**
 * The sockets `/proc/net/tcp` (or `tcp6`) lists as listening (state `0A`) on
 * `port`. Each row: `sl local rem st tx:rx tr:tm retrnsmt uid …`.
 */
export const listenersFromProcNetTcp = (table: string, port: number): readonly Listener[] => {
  const hexPort = port.toString(16).toUpperCase().padStart(4, '0')
  return table
    .split('\n')
    .slice(1)
    .map((row) => row.trim().split(/\s+/))
    .filter((cells) => cells.length > 7 && cells[3] === '0A' && cells[1]?.endsWith(`:${hexPort}`))
    .map((cells) => ({
      uid: Number(cells[7]),
      address: addressFromProcHex((cells[1] ?? '').split(':')[0] ?? ''),
    }))
    .filter((listener) => Number.isInteger(listener.uid))
}

/**
 * Where macOS keeps `lsof`, called by its path: the desktop starts the builder
 * with an empty `PATH`, and a name looked up on `PATH` could be anyone's.
 */
const LSOF_PATH = '/usr/sbin/lsof'

/**
 * The sockets `lsof` lists as listening on `port`. `lsof` answers 1 when
 * nothing listens; any other failure, or a missing `lsof`, rejects, and the
 * owner is then never trusted.
 */
export const lsofListeners = async (
  port: number,
  lsofPath: string = LSOF_PATH
): Promise<readonly Listener[]> => {
  const run = Bun.spawnSync([lsofPath, '-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-Fun'], {
    stdout: 'pipe',
    stderr: 'ignore',
    env: {},
  })
  if (run.exitCode !== 0 && run.exitCode !== 1) throw new Error('lsof did not answer')
  return listenersFromLsof(run.stdout.toString())
}

/** The sockets listening on `port`, read from the operating system; `undefined` where not checked. */
const portListeners = async (
  port: number,
  platform: NodeJS.Platform
): Promise<readonly Listener[] | undefined> => {
  if (platform === 'darwin') return lsofListeners(port)
  if (platform === 'linux') {
    const tables = await Promise.all(
      ['/proc/net/tcp', '/proc/net/tcp6'].map(async (path) =>
        Bun.file(path)
          .text()
          .catch(() => '')
      )
    )
    return tables.flatMap((table) => listenersFromProcNetTcp(table, port))
  }
  return undefined
}

/** One verdict per host. */
const each = (
  hosts: readonly string[],
  verdict: (host: string) => ListenerOwner
): Readonly<Record<string, ListenerOwner>> =>
  Object.fromEntries(hosts.map((host) => [host, verdict(host)]))

/**
 * Who answers a connection to each of `hosts` on `port`, read from one listing
 * of the port: this user, another, nobody, or not checked on this system
 * ([`listenersVerdict`] for that host alone). `platform` is the system the
 * owner is read on: this process's.
 */
export const listenerOwnersOf = (
  port: number,
  platform: NodeJS.Platform = process.platform,
  hosts: readonly string[] = ['127.0.0.1']
): Effect.Effect<Readonly<Record<string, ListenerOwner>>> =>
  Effect.tryPromise({
    try: async () => portListeners(port, platform),
    catch: (cause) => new LocalModelUnreachable({ cause }),
  }).pipe(
    Effect.map((listeners) => {
      const me = typeof process.getuid === 'function' ? process.getuid() : undefined
      return listeners === undefined || me === undefined
        ? each(hosts, () => 'unchecked')
        : each(hosts, (host) => listenersVerdict(listeners, [host], me))
    }),
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logWarning('[assist] the owner of the local model port could not be read', {
          cause: String(cause),
        })
      })
    ),
    // effect-swallow: logged above; an owner that cannot be read is never trusted ('other').
    Effect.orElseSucceed(() => each(hosts, () => 'other'))
  )

/** How long a connection to a loopback port may take to open. */
const CONNECT_TIMEOUT_MS = 1500

/**
 * Whether something listens on `host:port`: a connection opened and closed at
 * once, with no byte written to it.
 */
export const isPortListening = (host: string, port: number): Effect.Effect<boolean> =>
  Effect.tryPromise({
    try: async () =>
      new Promise<boolean>((resolve, reject) => {
        const timer = setTimeout(() => {
          resolve(false)
        }, CONNECT_TIMEOUT_MS)
        Bun.connect({
          hostname: host,
          port,
          socket: {
            open: (socket) => {
              clearTimeout(timer)
              socket.end()
              resolve(true)
            },
            data: () => undefined,
            error: () => undefined,
          },
        }).catch((cause: unknown) => {
          clearTimeout(timer)
          reject(cause instanceof Error ? cause : new Error(String(cause)))
        })
      }),
    catch: (cause) => new LocalModelUnreachable({ cause }),
  }).pipe(
    Effect.tapCause(() =>
      Effect.sync(() => {
        logWarning('[assist] nothing listens on the local model port')
      })
    ),
    // effect-swallow: logged above; a port that refuses the connection has nobody on it.
    Effect.orElseSucceed(() => false)
  )

/** A server on this computer is called straight, never through a proxy, whatever the environment says. */
const DIRECT = { proxy: false } as const

/** What the local model server says it is, or `undefined` when it does not answer. */
export const localModelVersion = (baseUrl: string): Effect.Effect<string | undefined> =>
  Effect.tryPromise({
    try: async () => {
      const response = await withFetchTimeout(
        `${baseUrl.replace(/\/+$/, '')}/api/version`,
        { method: 'GET', ...DIRECT },
        VERSION_TIMEOUT_MS
      )
      if (!response.ok) return undefined
      const body = parseJsonText(await response.text())
      const version =
        typeof body === 'object' && body !== null
          ? (body as Readonly<Record<string, unknown>>)['version']
          : undefined
      return typeof version === 'string' && version.length > 0 ? version : undefined
    },
    catch: (cause) => new LocalModelUnreachable({ cause }),
  }).pipe(
    Effect.tapCause(() =>
      Effect.sync(() => {
        logWarning('[assist] the local model server did not answer its version check')
      })
    ),
    // effect-swallow: logged above; a server that does not answer is reported as not answering.
    Effect.orElseSucceed(() => undefined)
  )
