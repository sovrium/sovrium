/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `FileTransfer` port on SFTP (`ssh2`) and FTP over TLS (`basic-ftp`).
 *
 * One request is one session, under ONE deadline that starts before the host
 * is resolved: the address judged (`file-transfer-address.ts`), the client
 * object acquired with `acquireRelease` (creating it is instant and opens
 * nothing), then the connection, the SSH key exchange or the TLS handshake
 * and the sign-in run as ordinary, interruptible work inside that deadline,
 * the library's own opening timeout set to what the deadline has left. When
 * the deadline passes, the scope's finalizer closes the client, connected or
 * half open, which destroys its socket: that ends a server that accepted the
 * connection and never spoke, and a read or a write it stopped answering.
 *
 * Messages never hold a credential: each one is written here, and any server
 * text that reaches one is scrubbed of the connection's password, passphrase
 * and key (`redactTransferSecrets`).
 */

import { Duration, Effect, Layer } from 'effect'
import {
  FileTransfer,
  TransferFailed,
  type TransferAnswer,
  type TransferRequest,
  type TransferServer,
} from '@/application/ports/services/file-transfer'
import { redactTransferSecrets } from '@/domain/models/app/automations/actions/transfer/transfer-path-service'
import { judgeTransferAddress } from './file-transfer-address'
import { closeFtpClient, createFtpClient, openFtpSession } from './ftp-session'
import { ftpRequest } from './ftp-transfer'
import {
  closeSftpClient,
  createSftpClient,
  openSftpSession,
  type OpeningDeadline,
  timedOutMessage,
  type SessionProgress,
} from './sftp-session'
import { sftpRequest } from './sftp-transfer'

/** Any thrown value as a transfer failure, its message scrubbed of the connection's secrets. */
const asFailure =
  (server: TransferServer, progress: SessionProgress) =>
  (error: unknown): TransferFailed => {
    const failure =
      error instanceof TransferFailed
        ? error
        : new TransferFailed({
            stage: 'connection-lost',
            sent: progress.sent,
            message: `the exchange with the server of '${server.connection}' failed`,
          })
    return new TransferFailed({
      stage: failure.stage,
      sent: failure.sent,
      message: redactTransferSecrets(failure.message, [
        server.password,
        server.passphrase,
        server.privateKey,
      ]),
    })
  }

const judged = (server: TransferServer, progress: SessionProgress) =>
  Effect.tryPromise({
    try: () => judgeTransferAddress(server.host, server.port),
    catch: asFailure(server, progress),
  }).pipe(
    Effect.flatMap((verdict) =>
      verdict.kind === 'address'
        ? Effect.succeed(verdict.address)
        : Effect.fail(
            new TransferFailed({
              stage: 'unreachable',
              sent: false,
              message: `the server of '${server.connection}' is unreachable (it does not resolve, or the outbound guard refuses its address)`,
            })
          )
    )
  )

/** The step's deadline as it stands now: its length and what is left of it. */
interface Clock {
  readonly totalMs: number
  readonly startedAt: number
}

/** One request's exchange: the server, its judged address, the request and its clocks. */
interface Exchange {
  readonly server: TransferServer
  readonly address: string
  readonly request: TransferRequest
  readonly progress: SessionProgress
  readonly clock: Clock
}

const openingDeadline = (clock: Clock): OpeningDeadline => ({
  totalMs: clock.totalMs,
  remainingMs: clock.totalMs - (Date.now() - clock.startedAt),
})

/** One request over SFTP: the client acquired, then opened and used interruptibly. */
const overSftp = ({ server, address, request, progress, clock }: Exchange) =>
  Effect.acquireRelease(Effect.sync(createSftpClient), (client) =>
    Effect.sync(() => closeSftpClient(client))
  ).pipe(
    Effect.flatMap((client) =>
      Effect.tryPromise({
        try: () => openSftpSession(client, server, address, openingDeadline(clock)),
        catch: asFailure(server, progress),
      })
    ),
    Effect.flatMap((session) =>
      Effect.tryPromise({
        try: () => sftpRequest(session, request, progress),
        catch: asFailure(server, progress),
      })
    )
  )

/** One request over FTP: the client acquired, then opened and used interruptibly. */
const overFtp = ({ server, address, request, progress, clock }: Exchange) =>
  Effect.acquireRelease(
    Effect.sync(() => createFtpClient(openingDeadline(clock).remainingMs)),
    (client) => Effect.sync(() => closeFtpClient(client))
  ).pipe(
    Effect.flatMap((client) =>
      Effect.tryPromise({
        try: () => openFtpSession(client, server, address, openingDeadline(clock)),
        catch: asFailure(server, progress),
      })
    ),
    Effect.flatMap((client) =>
      Effect.tryPromise({
        try: () => ftpRequest(client, request, progress),
        catch: asFailure(server, progress),
      })
    )
  )

const transfer = (
  server: TransferServer,
  request: TransferRequest,
  deadlineMs: number
): Effect.Effect<TransferAnswer, TransferFailed> => {
  const progress: SessionProgress = { sent: false }
  return Effect.suspend(() => {
    // Read when the deadline starts, not when the program is built.
    const clock: Clock = { totalMs: deadlineMs, startedAt: Date.now() }
    return Effect.scoped(
      Effect.flatMap(judged(server, progress), (address) =>
        server.protocol === 'sftp'
          ? overSftp({ server, address, request, progress, clock })
          : overFtp({ server, address, request, progress, clock })
      )
    )
  }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(deadlineMs),
      orElse: () =>
        Effect.fail(
          new TransferFailed({
            stage: 'timeout',
            sent: progress.sent,
            message: timedOutMessage(server.connection, { totalMs: deadlineMs, remainingMs: 0 }),
          })
        ),
    }),
    Effect.withSpan('connections.file-transfer', {
      attributes: { protocol: server.protocol, operation: request.kind },
    })
  )
}

export const FileTransferLive = Layer.effect(FileTransfer, Effect.succeed({ transfer }))
