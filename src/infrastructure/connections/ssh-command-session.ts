/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One command on an SSH host, on `ssh2`'s pure-JavaScript client ([internal ref] D3).
 *
 * - The opening compares the server's host key with the connection's
 *   fingerprint inside `hostVerifier`, during the key exchange, before the
 *   account name or any credential is sent; then it signs in. ssh2's own
 *   `readyTimeout` is what the step's deadline has left.
 * - The command runs in one `exec` session. Its standard output and standard
 *   error are read to the end, each kept up to the cap and the rest dropped;
 *   the input is written and closed at once, so a command waiting on its
 *   input never waits on the engine.
 * - Ending a session that has not exited sends the command a TERM signal, then
 *   closes the session and waits briefly for the host to close it too.
 *
 * Messages are written here and name the connection only: never the command
 * line, the input, the output or a credential.
 */

import { Client, utils, type Algorithms, type ClientChannel } from 'ssh2'
import { SshCommandFailed } from '@/application/ports/services/ssh-command'
import { sshKeyFingerprint } from './sftp-session'
import type { SshCommandRequest, SshHost } from '@/application/ports/services/ssh-command'

/** How long a session sent TERM is left before its channel and connection are closed. */
const TERM_GRACE_MS = 1000

const fail = (kind: SshCommandFailed['kind'], sent: boolean, message: string): SshCommandFailed =>
  new SshCommandFailed({ kind, sent, message })

/** The message of a command whose deadline passed, whichever clock noticed first. */
export const sshTimedOutMessage = (connection: string, totalMs: number): string =>
  `the command on the host of '${connection}' timed out after ${String(totalMs)} ms; it was sent TERM and its session closed`

const sameFingerprint = (presented: string, expected: string): boolean =>
  presented === expected.replace(/=+$/, '')

type HostKeyState = { hostKey: 'unchecked' | 'matched' | 'mismatched'; ready: boolean }

/**
 * The step's one unreachable message: a name that resolves to nothing, an
 * address the outbound guard refuses and a host offering none of the pinned
 * algorithms read alike.
 */
export const sshUnreachableMessage = (connection: string): string =>
  `the host of '${connection}' is unreachable (it does not resolve, or the outbound guard refuses its address)`

/**
 * Whether the handshake failed because the host offers none of the pinned
 * algorithms (`no matching key exchange algorithm`, `host key format`,
 * `cipher`, `MAC`): a host offering only SHA-1 or CBC is unreachable.
 */
const failedNegotiation = (error: Error & { readonly level?: string }): boolean =>
  error.level === 'handshake' && /no matching/i.test(error.message)

/** Why a connection that never became ready failed, the host key told apart. */
export const openingFailure = (
  host: SshHost,
  state: HostKeyState,
  error: Error & { readonly level?: string },
  totalMs: number
): SshCommandFailed => {
  if (error.level === 'client-timeout') {
    return fail('timeout', false, sshTimedOutMessage(host.connection, totalMs))
  }
  if (state.hostKey === 'mismatched') {
    return fail(
      'host-key',
      false,
      `the host key of the host of '${host.connection}' did not match its hostKeyFingerprint; nothing was sent`
    )
  }
  if (failedNegotiation(error))
    return fail('unreachable', false, sshUnreachableMessage(host.connection))
  return error.level === 'client-authentication'
    ? fail('sign-in', false, `the host of '${host.connection}' refused the sign-in`)
    : fail(
        'connect',
        false,
        `the host of '${host.connection}' could not be reached or closed the connection`
      )
}

/** ssh2's connection settings: the judged address, the credentials, the fingerprint check. */
/**
 * The algorithms the client offers: no SHA-1 (`ssh-rsa`, `hmac-sha1`,
 * `diffie-hellman-group14-sha1` and the rest) and no CBC cipher. A host
 * offering only those fails the step as unreachable.
 */
export const PINNED_SSH_ALGORITHMS: Algorithms = {
  kex: [
    'curve25519-sha256',
    'curve25519-sha256@libssh.org',
    'ecdh-sha2-nistp256',
    'ecdh-sha2-nistp384',
    'ecdh-sha2-nistp521',
    'diffie-hellman-group-exchange-sha256',
    'diffie-hellman-group14-sha256',
    'diffie-hellman-group16-sha512',
    'diffie-hellman-group18-sha512',
  ],
  serverHostKey: [
    'ssh-ed25519',
    'ecdsa-sha2-nistp256',
    'ecdsa-sha2-nistp384',
    'ecdsa-sha2-nistp521',
    'rsa-sha2-512',
    'rsa-sha2-256',
  ],
  // Each name is one ssh2 supports under Bun (chacha20-poly1305 is not).
  cipher: [
    'aes128-gcm@openssh.com',
    'aes256-gcm@openssh.com',
    'aes128-ctr',
    'aes192-ctr',
    'aes256-ctr',
  ],
  hmac: [
    'hmac-sha2-256-etm@openssh.com',
    'hmac-sha2-512-etm@openssh.com',
    'hmac-sha2-256',
    'hmac-sha2-512',
  ],
}

const connectConfig = (
  host: SshHost,
  address: string,
  state: HostKeyState,
  remainingMs: number
) => ({
  host: address,
  port: host.port,
  username: host.username,
  ...(host.password === undefined ? {} : { password: host.password }),
  ...(host.privateKey === undefined ? {} : { privateKey: host.privateKey }),
  ...(host.passphrase === undefined ? {} : { passphrase: host.passphrase }),
  tryKeyboard: false,
  algorithms: PINNED_SSH_ALGORITHMS,
  readyTimeout: Math.max(1, Math.ceil(remainingMs)),
  hostVerifier: (key: Buffer): boolean => {
    const matches = sameFingerprint(sshKeyFingerprint(key), host.hostKeyFingerprint)
    state.hostKey = matches ? 'matched' : 'mismatched'
    return matches
  },
})

/**
 * A client with no connection yet. An `error` it emits after its opening is
 * settled (a socket reset while the finalizer closes it) is not a crash.
 */
export const createSshClient = (): Client => {
  const client = new Client()
  client.on('error', () => undefined)
  return client
}

/** Close the client on every road: `end` says goodbye, `destroy` closes the socket. */
export const closeSshClient = (client: Client): void => {
  client.end()
  client.destroy()
}

/**
 * Connect `client` to `address`, verify the host key and sign in, ssh2
 * giving up when the deadline has nothing left.
 */
export const openSshConnection = (
  client: Client,
  host: SshHost,
  address: string,
  deadline: { readonly totalMs: number; readonly remainingMs: number }
): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    if (
      host.privateKey !== undefined &&
      utils.parseKey(host.privateKey, host.passphrase) instanceof Error
    ) {
      reject(
        fail(
          'sign-in',
          false,
          `the private key of connection '${host.connection}' could not be read (check its passphrase and format)`
        )
      )
      return
    }
    if (deadline.remainingMs <= 0) {
      reject(fail('timeout', false, sshTimedOutMessage(host.connection, deadline.totalMs)))
      return
    }
    const state: HostKeyState = { hostKey: 'unchecked', ready: false }
    client.on('error', (error: Error & { readonly level?: string }) => {
      if (!state.ready) reject(openingFailure(host, state, error, deadline.totalMs))
    })
    client.once('close', () => {
      if (!state.ready) {
        reject(fail('connect', false, `the host of '${host.connection}' closed the connection`))
      }
    })
    client.once('ready', () => {
      state.ready = true
      resolve()
    })
    client.connect(connectConfig(host, address, state, deadline.remainingMs))
  })

/** One output stream's kept bytes: at most the cap, and whether more came. */
interface KeptBytes {
  /** Grown by doubling, up to the cap: each byte is copied a bounded number of times. */
  buffer: Buffer | undefined
  size: number
  cut: boolean
}

const keep = (kept: KeptBytes, chunk: Buffer, cap: number): void => {
  const room = cap - kept.size
  if (chunk.length > room) kept.cut = true
  if (room <= 0) return
  const taken = Math.min(chunk.length, room)
  const needed = kept.size + taken
  if (kept.buffer === undefined || kept.buffer.length < needed) {
    const grown = Buffer.allocUnsafe(
      Math.min(cap, Math.max(needed, (kept.buffer?.length ?? 0) * 2))
    )
    kept.buffer?.copy(grown, 0, 0, kept.size)
    kept.buffer = grown
  }
  chunk.copy(kept.buffer, kept.size, 0, taken)
  kept.size = needed
}

/** The bytes kept, as one buffer: no copy of the chunks beyond the one made as they arrived. */
const keptBytes = (kept: KeptBytes): Buffer =>
  kept.buffer === undefined ? Buffer.alloc(0) : kept.buffer.subarray(0, kept.size)

/** How the command ended, with what was kept of its outputs. */
export interface SshExecEnd {
  readonly exitCode: number | undefined
  readonly signal: string | undefined
  readonly stdout: Uint8Array
  readonly stderr: Uint8Array
  readonly stdoutTruncated: boolean
  readonly stderrTruncated: boolean
}

/** An open `exec` session: its channel, whether it ended, and the promise of its end. */
export interface SshExec {
  readonly channel: ClientChannel
  readonly state: { ended: boolean }
  readonly finished: Promise<SshExecEnd>
}

/** The end of `channel`, its outputs collected from the first byte. */
const collect = (
  host: SshHost,
  channel: ClientChannel,
  request: SshCommandRequest,
  state: { ended: boolean }
): Promise<SshExecEnd> =>
  new Promise<SshExecEnd>((resolve, reject) => {
    const stdout: KeptBytes = { buffer: undefined, size: 0, cut: false }
    const stderr: KeptBytes = { buffer: undefined, size: 0, cut: false }
    const exit: { code: number | undefined; signal: string | undefined; seen: boolean } = {
      code: undefined,
      signal: undefined,
      seen: false,
    }
    channel.on('data', (chunk: Buffer) => keep(stdout, chunk, request.maxOutputBytes))
    channel.stderr.on('data', (chunk: Buffer) => keep(stderr, chunk, request.maxOutputBytes))
    channel.on('exit', (code: number | null, signal?: string) => {
      exit.seen = true
      exit.code = typeof code === 'number' ? code : undefined
      exit.signal = typeof signal === 'string' ? signal : undefined
    })
    channel.on('error', () => undefined)
    channel.once('close', () => {
      state.ended = true
      if (!exit.seen) {
        reject(
          fail(
            'connection-lost',
            true,
            `the session on the host of '${host.connection}' closed before the command exited`
          )
        )
        return
      }
      resolve({
        exitCode: exit.code,
        signal: exit.signal,
        stdout: keptBytes(stdout),
        stderr: keptBytes(stderr),
        stdoutTruncated: stdout.cut,
        stderrTruncated: stderr.cut,
      })
    })
  })

/**
 * Open one `exec` session for the command line on a signed-in `client`, its
 * outputs collected from the first byte and its input written and closed.
 */
export const openSshExec = (
  client: Client,
  host: SshHost,
  request: SshCommandRequest
): Promise<SshExec> =>
  new Promise<SshExec>((resolve, reject) => {
    const lost = (): void =>
      reject(
        fail(
          'connection-lost',
          false,
          `the connection to the host of '${host.connection}' was closed`
        )
      )
    client.once('close', lost)
    client.exec(request.commandLine, (error, channel) => {
      client.removeListener('close', lost)
      if (error !== undefined) {
        reject(fail('refused', false, `the host of '${host.connection}' refused to run a command`))
        return
      }
      const state = { ended: false }
      const finished = collect(host, channel, request, state)
      // An end no one waits for yet (the deadline passed first) is not an unhandled rejection.
      finished.catch(() => undefined)
      channel.end(request.stdin)
      resolve({ channel, state, finished })
    })
  })

/** What `sendTerm` reads of an ssh2 channel past its public surface. */
interface RawChannel {
  readonly outgoing?: { readonly id: number; readonly state: string }
  readonly _client?: { readonly _protocol?: { signal: (id: number, name: string) => void } }
}

/**
 * Send the command a TERM signal. ssh2's `signal()` (1.17 and 2.0) sends nothing once
 * the session's input is closed, which it always is here (the input is
 * written and closed at once); the protocol (RFC 4254, 6.9) allows a signal
 * on a session whose input is closed, so the request goes to ssh2's protocol
 * writer directly, while the session is still open on the engine's side.
 */
const sendTerm = (channel: ClientChannel): void => {
  // eslint-disable-next-line sovrium/no-double-assertion -- ssh2 types no channel internals; the fields read are guarded below
  const raw = channel as unknown as RawChannel
  const { outgoing } = raw
  if (outgoing === undefined || (outgoing.state !== 'open' && outgoing.state !== 'eof')) return
  raw._client?._protocol?.signal(outgoing.id, 'TERM')
}

/**
 * End a session: a command still running is sent TERM, the session is
 * closed, and the host is given a moment to close it too. Never rejects.
 */
export const closeSshExec = (exec: SshExec): Promise<void> =>
  new Promise<void>((resolve) => {
    if (exec.state.ended) {
      resolve()
      return
    }
    // TERM first; one second later the channel is closed whatever the host did
    // with the signal, and the caller then closes the connection.
    const timer = setTimeout(() => {
      try {
        exec.channel.close()
      } catch {
        // The connection is already gone: nothing left to close.
      }
      resolve()
    }, TERM_GRACE_MS)
    exec.channel.once('close', () => {
      clearTimeout(timer)
      resolve()
    })
    try {
      sendTerm(exec.channel)
    } catch {
      // The connection is already gone: nothing left to signal.
      clearTimeout(timer)
      resolve()
    }
  })
