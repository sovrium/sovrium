/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `SshCommand` port on `ssh2`'s client.
 *
 * One command is one connection, under ONE deadline that starts before the
 * host is resolved: the address judged by the outbound check every socket
 * dial uses (`infrastructure/egress/socket-address.ts`, the same judge as the
 * SFTP steps and an outside table's database; the name is resolved there once and the judged address is dialled, never
 * resolved again), then the client acquired with `acquireRelease` (creating
 * it opens nothing), the connection, the host key check and the sign-in, and
 * the `exec` session, itself acquired with `acquireRelease`. When the
 * deadline passes, the scope closes them in reverse: the session's finalizer
 * sends the command TERM and closes the session, the client's closes the
 * connection. The same finalizers run on every other road.
 *
 * Messages never hold a credential, the command line, the input or the
 * output: each one is written in `ssh-command-session.ts`, and any other
 * thrown value becomes a fixed message naming the connection.
 */

import { Duration, Effect, Layer } from 'effect'
import {
  SshCommand,
  SshCommandFailed,
  type SshCommandAnswer,
  type SshCommandRequest,
  type SshHost,
} from '@/application/ports/services/ssh-command'
import { judgeSocketAddress } from '@/infrastructure/egress/socket-address'
import {
  closeSshClient,
  closeSshExec,
  createSshClient,
  openSshConnection,
  openSshExec,
  sshTimedOutMessage,
  sshUnreachableMessage,
  type SshExec,
} from './ssh-command-session'

/** Any thrown value as a command failure: ours as it is, anything else a fixed message. */
const asFailure =
  (host: SshHost, sent: boolean) =>
  (error: unknown): SshCommandFailed =>
    error instanceof SshCommandFailed
      ? error
      : new SshCommandFailed({
          kind: 'connection-lost',
          sent,
          message: `the exchange with the host of '${host.connection}' failed`,
        })

/**
 * The address the outbound socket judge (`judgeSocketAddress`, the one every
 * socket dial asks) gave for the host, or the one unreachable failure: a name
 * that resolves to nothing and an address the guard refuses read alike.
 */
const judged = (host: SshHost) =>
  Effect.tryPromise({
    try: () => judgeSocketAddress(host.host, host.port),
    catch: asFailure(host, false),
  }).pipe(
    Effect.flatMap((verdict) =>
      verdict.kind === 'address'
        ? Effect.succeed(verdict.address)
        : Effect.fail(
            new SshCommandFailed({
              kind: 'unreachable',
              sent: false,
              message: sshUnreachableMessage(host.connection),
            })
          )
    )
  )

/** The client, closed on every road. */
const sshClient = Effect.acquireRelease(Effect.sync(createSshClient), (client) =>
  Effect.sync(() => closeSshClient(client))
)

/** The `exec` session, ended on every road: TERM to a command still running, then closed. */
const sshExec = (
  client: Parameters<typeof closeSshClient>[0],
  host: SshHost,
  request: SshCommandRequest
) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: () => openSshExec(client, host, request),
      catch: asFailure(host, false),
    }),
    (exec: SshExec) =>
      // effect-promise: total -- closeSshExec never rejects: it resolves on close or after its grace
      Effect.promise(() => closeSshExec(exec))
  )

const run = (
  host: SshHost,
  request: SshCommandRequest,
  deadlineMs: number
): Effect.Effect<SshCommandAnswer, SshCommandFailed> =>
  Effect.suspend(() => {
    // Read when the deadline starts, not when the program is built.
    const startedAt = Date.now()
    return Effect.scoped(
      Effect.gen(function* () {
        const address = yield* judged(host)
        const client = yield* sshClient
        yield* Effect.tryPromise({
          try: () =>
            openSshConnection(client, host, address, {
              totalMs: deadlineMs,
              remainingMs: deadlineMs - (Date.now() - startedAt),
            }),
          catch: asFailure(host, false),
        })
        const exec = yield* sshExec(client, host, request)
        const end = yield* Effect.tryPromise({
          try: () => exec.finished,
          catch: asFailure(host, true),
        })
        return { ...end, durationMs: Date.now() - startedAt }
      })
    )
  }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(deadlineMs),
      orElse: () =>
        Effect.fail(
          new SshCommandFailed({
            kind: 'timeout',
            sent: true,
            message: sshTimedOutMessage(host.connection, deadlineMs),
          })
        ),
    }),
    Effect.withSpan('connections.ssh-command')
  )

export const SshCommandLive = Layer.effect(SshCommand, Effect.succeed({ run }))
