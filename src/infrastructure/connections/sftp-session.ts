/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Opening one SFTP session on `ssh2`'s pure-JavaScript client ([internal ref] D3):
 * the host key compared with the connection's fingerprint inside
 * `hostVerifier`, during the key exchange and before the user name or any
 * credential is sent, then the sign-in and the SFTP channel. A session
 * carries the promise that rejects when its connection is lost, which every
 * operation races (`sftp-transfer.ts`). The engine never generates a key; a
 * private key that does not parse fails naming the connection, never the key.
 *
 * The client object is created apart from the opening (`createSftpClient`),
 * so the caller holds it before any socket exists and its finalizer closes a
 * client that connected and never signed in. The opening itself runs under
 * the step's deadline, and ssh2's own `readyTimeout` is the time that
 * deadline has left: never off, never longer than the step.
 */

import { createHash } from 'node:crypto'
import { Client, utils, type SFTPWrapper } from 'ssh2'
import { TransferFailed } from '@/application/ports/services/file-transfer'
import type { TransferServer } from '@/application/ports/services/file-transfer'

/** The step's deadline as the opening sees it: its whole length and what is left of it. */
export interface OpeningDeadline {
  readonly totalMs: number
  readonly remainingMs: number
}

/** The message of a step whose deadline passed, whichever clock noticed first. */
export const timedOutMessage = (connection: string, deadline: OpeningDeadline): string =>
  `the exchange with the server of '${connection}' timed out after ${String(deadline.totalMs)} ms`

/** Where a session is, for the failure a loss or a deadline reports. */
export interface SessionProgress {
  /** The request may have reached the server: an upload, rename or delete is never sent again. */
  sent: boolean
}

/** An open session: its SFTP channel, and the promise that rejects when the connection is lost. */
export interface SftpSession {
  readonly client: Client
  readonly sftp: SFTPWrapper
  readonly lost: Promise<never>
}

const fail = (stage: TransferFailed['stage'], sent: boolean, message: string): TransferFailed =>
  new TransferFailed({ stage, sent, message })

/** `SHA256:<base64, unpadded>` of a host key blob. */
export const sshKeyFingerprint = (key: Buffer): string =>
  `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`

const sameFingerprint = (presented: string, expected: string): boolean =>
  presented === expected.replace(/=+$/, '')

/** Why the private key cannot be used, or `undefined` when it parses. */
const keyRefusal = (server: TransferServer): string | undefined => {
  if (server.privateKey === undefined) return undefined
  const parsed = utils.parseKey(server.privateKey, server.passphrase)
  return parsed instanceof Error
    ? `the private key of connection '${server.connection}' could not be read (check its passphrase and format)`
    : undefined
}

type HostKeyState = { hostKey: 'unchecked' | 'matched' | 'mismatched'; ready: boolean }

/** The promise every operation races: it rejects when the connection closes or ends. */
const lossOf = (client: Client, server: TransferServer): Promise<never> => {
  const lost = new Promise<never>((_, rejectLost) => {
    const onLost = (): void =>
      rejectLost(
        fail(
          'connection-lost',
          true,
          `the connection to the server of '${server.connection}' was closed`
        )
      )
    client.once('close', onLost)
    client.once('end', onLost)
  })
  // A loss with no operation waiting on it is not an unhandled rejection.
  lost.catch(() => undefined)
  return lost
}

/** Why a connection that never became ready failed, the host key told apart. */
const openingFailure = (
  server: TransferServer,
  state: HostKeyState,
  error: Error & { readonly level?: string },
  deadline: OpeningDeadline
): TransferFailed => {
  if (error.level === 'client-timeout') {
    return fail('timeout', false, timedOutMessage(server.connection, deadline))
  }
  if (state.hostKey === 'mismatched') {
    return fail(
      'host-key',
      false,
      `the host key of the server of '${server.connection}' did not match its hostKeyFingerprint; nothing was sent`
    )
  }
  return error.level === 'client-authentication'
    ? fail('sign-in', false, `the server of '${server.connection}' refused the sign-in`)
    : fail(
        'connect',
        false,
        `the server of '${server.connection}' could not be reached or closed the connection`
      )
}

/** ssh2's connection settings: the judged address, the credentials, the fingerprint check. */
const connectConfig = (
  server: TransferServer,
  address: string,
  state: HostKeyState,
  deadline: OpeningDeadline
) => ({
  host: address,
  port: server.port,
  username: server.username,
  ...(server.password === undefined ? {} : { password: server.password }),
  ...(server.privateKey === undefined ? {} : { privateKey: server.privateKey }),
  ...(server.passphrase === undefined ? {} : { passphrase: server.passphrase }),
  tryKeyboard: false,
  // What the step's deadline has left: ssh2 gives up on a silent server no later than the step.
  readyTimeout: Math.max(1, Math.ceil(deadline.remainingMs)),
  hostVerifier: (key: Buffer): boolean => {
    const matches = sameFingerprint(sshKeyFingerprint(key), server.hostKeyFingerprint ?? '')
    state.hostKey = matches ? 'matched' : 'mismatched'
    return matches
  },
})

/**
 * A client with no connection yet. An `error` it emits after its opening is
 * settled (a socket reset while the finalizer closes it) is not a crash.
 */
export const createSftpClient = (): Client => {
  const client = new Client()
  client.on('error', () => undefined)
  return client
}

/**
 * Connect `client` to `address`, verify the host key, sign in and open the
 * SFTP channel, ssh2 giving up when the deadline has nothing left. Rejects
 * with a {@link TransferFailed} naming the stage.
 */
export const openSftpSession = (
  client: Client,
  server: TransferServer,
  address: string,
  deadline: OpeningDeadline
): Promise<SftpSession> =>
  new Promise<SftpSession>((resolve, reject) => {
    const refusal = keyRefusal(server)
    if (refusal !== undefined) {
      reject(fail('sign-in', false, refusal))
      return
    }
    if (deadline.remainingMs <= 0) {
      reject(fail('timeout', false, timedOutMessage(server.connection, deadline)))
      return
    }
    const state: HostKeyState = { hostKey: 'unchecked', ready: false }
    const lost = lossOf(client, server)
    client.on('error', (error: Error & { readonly level?: string }) => {
      if (!state.ready) reject(openingFailure(server, state, error, deadline))
    })
    client.once('close', () => {
      if (!state.ready) {
        reject(fail('connect', false, `the server of '${server.connection}' closed the connection`))
      }
    })
    client.once('ready', () => {
      client.sftp((error, sftp) => {
        if (error !== undefined) {
          reject(fail('connect', false, `the server of '${server.connection}' offers no SFTP`))
          return
        }
        state.ready = true
        resolve({ client, sftp, lost })
      })
    })
    client.connect(connectConfig(server, address, state, deadline))
  })

/**
 * Close the client on every road, signed in or half open: `end` says goodbye
 * when the connection is up, `destroy` closes the socket whatever its state.
 */
export const closeSftpClient = (client: Client): void => {
  client.end()
  client.destroy()
}
