/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Opening one FTP session over explicit TLS on `basic-ftp` ([internal ref] D4).
 *
 * - TLS first: `AUTH TLS` and the handshake happen before `USER`, the
 *   certificate verified against the connection's `ca` or the system's
 *   trusted authorities and against the host as the operator wrote it, so a
 *   server that offers no TLS or an untrusted certificate never sees the user
 *   name or the password. `PBSZ 0` and `PROT P` are then required, not tried:
 *   a server refusing them fails the step before any transfer. `tls: off` is
 *   accepted only when the judged address is this machine.
 * - The control connection goes to the judged address; every data connection
 *   goes there too (`basic-ftp` takes the control connection's address for
 *   `EPSV`, and refuses a `PASV` reply naming another host, which is kept
 *   off), so a server cannot steer a transfer elsewhere.
 * - The client object is created apart from the opening (`createFtpClient`),
 *   so the caller holds it before any socket exists and closes it on every
 *   road, a client half open included. Its own timeout is the time the step's
 *   deadline has left when it is created: never off, never longer than the
 *   step. A greeting, a handshake or a sign-in the server never answers fails
 *   as the step's timeout, whichever clock notices first.
 */

import { isIP } from 'node:net'
import { checkServerIdentity, type PeerCertificate } from 'node:tls'
import { Client } from 'basic-ftp'
import { TransferFailed } from '@/application/ports/services/file-transfer'
import { isLoopbackAddress } from './file-transfer-address'
import { timedOutMessage, type OpeningDeadline } from './sftp-session'
import type { TransferServer } from '@/application/ports/services/file-transfer'

/** The most bytes of listing a session reads from one directory. */
export const MAX_LISTING_BYTES = 8 * 1024 * 1024

const fail = (stage: TransferFailed['stage'], sent: boolean, message: string): TransferFailed =>
  new TransferFailed({ stage, sent, message })

/** The FTP reply code of a failure, when the server answered one. */
export const replyCode = (error: unknown): number | undefined => {
  const code = (error as { readonly code?: unknown } | undefined)?.code
  return typeof code === 'number' ? code : undefined
}

/** basic-ftp's own timeout: `Timeout (control socket)`, `Timeout (data socket)`. */
const isClientTimeout = (error: unknown): boolean =>
  error instanceof Error && error.message.startsWith('Timeout (')

/** The TLS options of the control and data connections: verified, to the host as written. */
const tlsOptionsOf = (server: TransferServer, address: string) => ({
  host: address,
  ...(isIP(server.host) === 0 ? { servername: server.host } : {}),
  ...(server.ca === undefined ? {} : { ca: [server.ca] }),
  rejectUnauthorized: true,
  minVersion: 'TLSv1.2' as const,
  checkServerIdentity: (_address: string, certificate: PeerCertificate) =>
    checkServerIdentity(server.host, certificate),
})

/**
 * A client with no connection yet, its timeout the time the deadline has
 * left (at least one millisecond: basic-ftp reads zero as "no timeout").
 */
export const createFtpClient = (remainingMs: number): Client =>
  new Client(Math.max(1, Math.ceil(remainingMs)), {
    allowSeparateTransferHost: false,
    maxListingBytes: MAX_LISTING_BYTES,
  })

/** Close the client on every road, signed in or half open: its sockets are destroyed. */
export const closeFtpClient = (client: Client): void => {
  client.close()
}

/** One stage of the opening, its failure the one the step reports, the client closed on it. */
const step = async (
  client: Client,
  run: () => Promise<unknown>,
  failure: () => TransferFailed,
  timedOut: () => TransferFailed
) => {
  try {
    await run()
  } catch (error) {
    client.close()
    throw isClientTimeout(error) ? timedOut() : failure()
  }
}

/** Binary mode, and under TLS the data connections protected: `PROT P` required, not tried. */
const settle = async (client: Client, server: TransferServer): Promise<void> => {
  await client.useDefaultSettings()
  if (server.tls === 'required') {
    await client.send('PBSZ 0')
    await client.send('PROT P')
  }
}

/** `USER` and `PASS`, then the session settled: binary mode, data connections protected. */
const signIn = async (
  client: Client,
  server: TransferServer,
  timedOut: () => TransferFailed
): Promise<void> => {
  const name = server.connection
  const login = { code: undefined as number | undefined }
  await step(
    client,
    () =>
      client.login(server.username, server.password).catch((error: unknown) => {
        login.code = replyCode(error)
        throw error
      }),
    () =>
      login.code === undefined
        ? fail('connect', false, `the server of '${name}' closed the connection`)
        : fail('sign-in', false, `the server of '${name}' refused the sign-in`),
    timedOut
  )
  await step(
    client,
    () => settle(client, server),
    () => fail('tls', false, `the server of '${name}' refused to protect its data connections`),
    timedOut
  )
}

/**
 * Connect `client` to `address`, set up TLS, sign in. Rejects with a
 * {@link TransferFailed} naming the stage.
 */
export const openFtpSession = async (
  client: Client,
  server: TransferServer,
  address: string,
  deadline: OpeningDeadline
): Promise<Client> => {
  const name = server.connection
  if (server.tls === 'off' && !isLoopbackAddress(address)) {
    throw fail('tls', false, `connection '${name}' has tls off: it only reaches this machine`)
  }
  const timedOut = () => fail('timeout', false, timedOutMessage(name, deadline))
  if (deadline.remainingMs <= 0) throw timedOut()
  await step(
    client,
    () => client.connect(address, server.port),
    () => fail('connect', false, `the server of '${name}' could not be reached`),
    timedOut
  )
  if (server.tls === 'required') {
    await step(
      client,
      () => client.useTLS(tlsOptionsOf(server, address)),
      () =>
        fail(
          'tls',
          false,
          `the server of '${name}' did not establish a trusted TLS connection; nothing was sent`
        ),
      timedOut
    )
  }
  await signIn(client, server, timedOut)
  return client
}
