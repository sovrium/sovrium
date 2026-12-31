/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a lock file names an instance that is SERVING, not merely a pid that
 * exists.
 *
 * `kill(pid, 0)` alone is not enough: a server whose terminal closed can stay in
 * the process table while it exits (state `E` on macOS) with its sockets already
 * gone, and after a reboot the pid may belong to another program. Both answer
 * "running" and both serve nothing, so a run that trusted the pid alone
 * reported a session as serving, or refused to start, over a port nobody
 * listened on.
 *
 * A lock is written only once the listener is bound (`server-sidecar-files.ts`),
 * and a `--watch` reload swaps the handler on the SAME listener, so there is no
 * moment a live instance holds a lock without holding its port or socket: a
 * booting instance has no lock yet. Nothing here signals the pid.
 */

import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { isUnbindableAddress, isAddressInUse } from '@/infrastructure/server/port-availability'
import type { LockFileData } from '@/infrastructure/server/lock-file'

/** Every address a server can have bound the port on, without knowing its host. */
const PROBE_ADDRESSES: readonly string[] = ['0.0.0.0', '::', '127.0.0.1', '::1']

/** How long a Unix socket connect may take before the instance is assumed to serve. */
const SOCKET_PROBE_MS = 1000

/**
 * Bind `hostname:port` and let go at once; throws the bind's own error when the
 * system refuses it. The network seam of {@link isPortHeld}, replaced in tests.
 */
export type BindProbe = (hostname: string, port: number) => void

const bindAndRelease: BindProbe = (hostname, port) => {
  Bun.listen({ hostname, port, socket: { data: () => undefined } }).stop(true)
}

/** `[fe80::1]` → `fe80::1`: a bind takes the bare address. */
const unbracketed = (host: string): string =>
  host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host

/**
 * The addresses to probe for a lock written by a server bound to `host`.
 *
 * A server bound to ONE address that is neither a wildcard nor a loopback (a
 * LAN address set through `SOVRIUM_BIND_HOST`) holds the port on that address
 * alone. macOS lets a wildcard or loopback bind succeed beside it, so probing
 * those four would read a live server as gone: that address is probed instead.
 * A lock with no host (written by an older server), a wildcard and a loopback
 * keep the four addresses.
 */
export const probeAddresses = (host: string | undefined): readonly string[] => {
  if (host === undefined) return PROBE_ADDRESSES
  const bare = unbracketed(host.trim())
  if (bare === '' || bare === '0.0.0.0' || bare === '::' || isLoopbackHostname(bare)) {
    return PROBE_ADDRESSES
  }
  return [bare]
}

/**
 * Whether anything holds TCP `port` on the addresses a server bound to `host`
 * could hold it on, by binding each and letting go at once. Errs on the side
 * of "held": only binds that SUCCEED prove the port is free. A refusal that is
 * not a conflict (a privileged port, a sandbox) answers held, so a server this
 * account cannot probe is never taken for a dead one. An address this machine
 * cannot bind at all (no IPv6, or a LAN address it no longer has) holds nothing.
 *
 * @param bind - the bind-and-release seam, a real `Bun.listen` in production
 */
export const isPortHeld = (
  port: number,
  host?: string,
  bind: BindProbe = bindAndRelease
): boolean =>
  probeAddresses(host).some((hostname) => {
    try {
      bind(hostname, port)
      return false
    } catch (error) {
      return isAddressInUse(error) || !isUnbindableAddress(error)
    }
  })

/**
 * Whether a Unix socket accepts a connection. A refused or missing socket is
 * silent; a connect that neither succeeds nor fails within a second answers
 * "serving", the safe side.
 */
export const socketAnswers = (socketPath: string): Promise<boolean> =>
  new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(true), SOCKET_PROBE_MS)
    const settle = (answer: boolean): void => {
      clearTimeout(timer)
      resolve(answer)
    }
    Bun.connect({ unix: socketPath, socket: { data: () => undefined } }).then(
      (socket) => {
        socket.end()
        settle(true)
      },
      // effect-swallow: a refused connect IS the answer, a silent socket.
      () => settle(false)
    )
  })

/** Whether the listener a lock names answers: its port is held, or its socket accepts. */
export const lockListenerAnswers = (
  lock: Readonly<Pick<LockFileData, 'port' | 'socketPath' | 'host'>>,
  bind: BindProbe = bindAndRelease
): Promise<boolean> => {
  if (lock.socketPath !== undefined) return socketAnswers(lock.socketPath)
  if (typeof lock.port === 'number') return Promise.resolve(isPortHeld(lock.port, lock.host, bind))
  // A lock naming no listener is not one this engine wrote: keep the old answer.
  return Promise.resolve(true)
}

/** How a lock that names a pid relates to the instance it claims. */
export type LockLiveness = 'serving' | 'exited' | 'silent'

/**
 * `serving` when the pid exists AND its listener answers; `exited` when the pid
 * is gone; `silent` when the pid exists but nothing answers where the lock says
 * it serves. Only `serving` holds the lock.
 *
 * @param isRunning - the pid check, `isProcessRunning` in production
 * @param bind - the port probe's bind-and-release seam, a real bind in production
 */
export const lockLiveness = async (
  lock: Readonly<Pick<LockFileData, 'pid' | 'port' | 'socketPath' | 'host'>>,
  isRunning: (pid: number) => boolean,
  bind: BindProbe = bindAndRelease
): Promise<LockLiveness> => {
  if (!isRunning(lock.pid)) return 'exited'
  return (await lockListenerAnswers(lock, bind)) ? 'serving' : 'silent'
}

/** Where a lock says its instance listens, for a sentence: `port 3000` or `socket /run/app.sock`. */
export const listenPhrase = (lock: Readonly<Pick<LockFileData, 'port' | 'socketPath'>>): string =>
  lock.socketPath !== undefined ? `socket ${lock.socketPath}` : `port ${String(lock.port)}`
