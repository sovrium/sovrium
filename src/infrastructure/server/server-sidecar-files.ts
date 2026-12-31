/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two sidecar files a bound listener owns — the lock file `sovrium stop`
 * reads, and the status file a supervisor reads — written once the server is
 * bound (`server.ts`).
 */

import { Effect } from 'effect'
import { logWarning } from '@/infrastructure/logging/logger'
import { writeLockFile as writeLockFileToDisk } from '@/infrastructure/server/lock-file'
import { LockFileWriteError } from '@/infrastructure/server/lock-file-write-error'
import { publishServerStatus } from '@/infrastructure/server/status-file'

/**
 * Write lock file for server management (stop/restart/duplicate detection)
 * Must be written before startup summary so the lock file exists when
 * external tools detect the server URL in stdout.
 *
 * Includes configHash and configPath for reload/restart support.
 */
const writeLockFile = (
  listen: ListenAddress,
  configHash: string,
  configPath: string
): Effect.Effect<void, never> =>
  Effect.tryPromise({
    try: () =>
      writeLockFileToDisk({
        pid: process.pid,
        ...listenFields(listen),
        ...lockHostField(listen),
        configHash,
        configPath,
      }),
    catch: (cause) => new LockFileWriteError(cause),
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        // Worth a WARNING rather than silence: without the lock file
        // `sovrium stop` and `sovrium restart` cannot find this process, so the
        // operator's next command fails for a reason that happened at boot.
        logWarning(`[server] could not write the lock file: ${String(cause)}`)
      })
    ),
    // effect-swallow: see the tap above. A server that cannot write its lock
    // file still serves correctly, so this must not fail the boot.
    Effect.ignore
  )

/**
 * Write BOTH sidecar files a bound listener owns: the lock file, and the status
 * file beside it.
 *
 * One call rather than two at the boot site, because the two are one fact —
 * there is an instance, here is its port and its config — split across two
 * readers. `sovrium stop` reads the first; a supervisor, a container and a CI
 * step read the second, and unlike the developer watching the banner they have
 * no terminal to fall back on. Publishing the status file only under `--watch`
 * was the obvious cheaper option and is exactly wrong: it would exist wherever
 * it is least needed.
 *
 * Best-effort on both halves. A server that cannot write a sidecar still serves
 * correctly, and a boot that failed over one would be a worse outcome than the
 * blind supervisor it was meant to prevent.
 */
export const writeSidecarFiles = (
  listen: ListenAddress,
  configHash: string,
  configPath: string,
  reload: boolean
): Effect.Effect<void, never> =>
  Effect.gen(function* () {
    yield* writeLockFile(listen, configHash, configPath)
    // A `--watch` reload boot leaves the status file to the watcher, which
    // publishes the save's verdict (`lastReload`) once the boot is done. A
    // `serving` document published HERE would bump `seq` while still carrying
    // the previous save's verdict, so a poller waiting for "seq moved and
    // serving" would read the one before.
    if (reload) return
    // effect-promise: total -- publishServerStatus catches its own write failures and resolves
    yield* Effect.promise(() =>
      publishServerStatus({ state: 'serving', ...listenFields(listen), configHash, configPath })
    )
  })

/** Where a bound listener answers: a TCP port on a host, or a Unix socket. */
interface ListenAddress {
  readonly port: number | undefined
  readonly socketPath: string | undefined
  /** The host the TCP listener bound; recorded in the lock only. */
  readonly host?: string | undefined
}

/**
 * The listener as the sidecar files record it: `socketPath` for a socket-bound
 * instance and no port at all — inventing one would send a reader to a port
 * nothing listens on — otherwise the bound `port`.
 */
const listenFields = (
  listen: ListenAddress
): { readonly port: number } | { readonly socketPath: string } =>
  listen.socketPath !== undefined ? { socketPath: listen.socketPath } : { port: listen.port ?? 0 }

/**
 * The bound host as the lock records it, for a TCP listener only: `stop`,
 * `reload` and a second `start` probe the port on that host to tell a serving
 * instance from a stale lock (`lock-liveness.ts`).
 */
const lockHostField = (listen: ListenAddress): { readonly host?: string } =>
  listen.socketPath === undefined && listen.host !== undefined ? { host: listen.host } : {}
