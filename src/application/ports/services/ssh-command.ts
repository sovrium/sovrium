/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SSH hosts, as the `ssh/command` step sees them: one command run on a
 * declared host, under one deadline.
 *
 * The implementation resolves the host once, judges the address with the
 * outbound check every socket dial uses, compares the server's host key with
 * the connection's fingerprint before the account name or any credential is
 * sent, signs in, opens one session, sends the command line, writes the input
 * and closes it, and reads the exit. At the deadline the command is sent a
 * TERM signal and the session and the connection are closed. Nothing is
 * retried here. Its failures carry a kind from a closed set and a message
 * that never holds a credential, an argument, the input or the output.
 */

import { Context, Data, type Effect } from 'effect'

/** The host a step signs in to, its `$env.` references already read. */
export interface SshHost {
  /** The connection's name, for the messages a reader sees. */
  readonly connection: string
  readonly host: string
  readonly port: number
  readonly username: string
  readonly password?: string | undefined
  readonly privateKey?: string | undefined
  readonly passphrase?: string | undefined
  /** `SHA256:<base64>`, compared before anything is sent. */
  readonly hostKeyFingerprint: string
}

/** One command: the line the host's shell reads, its input, and how much output is kept. */
export interface SshCommandRequest {
  /** The fixed command text and its arguments, each already quoted as one word. */
  readonly commandLine: string
  /** Written to the command's standard input, which is then closed. */
  readonly stdin: string
  /** Bytes of standard output, and of standard error, kept; the rest is read and dropped. */
  readonly maxOutputBytes: number
}

/** How a command ended, with the bytes kept of each output. */
export interface SshCommandAnswer {
  /** The exit code, or `undefined` when the command ended on a signal. */
  readonly exitCode: number | undefined
  /** The signal that ended the command, when it did not exit. */
  readonly signal: string | undefined
  readonly stdout: Uint8Array
  readonly stderr: Uint8Array
  /** More bytes than `maxOutputBytes` were written on that output. */
  readonly stdoutTruncated: boolean
  readonly stderrTruncated: boolean
  /** Milliseconds from resolving the host to the exit. */
  readonly durationMs: number
}

/** Why a command did not run to its exit: a closed set. */
export type SshCommandFailureKind =
  'unreachable' | 'host-key' | 'sign-in' | 'connect' | 'refused' | 'connection-lost' | 'timeout'

/** A command that did not run to its exit. `sent`: the command may have reached the host. */
export class SshCommandFailed extends Data.TaggedError('SshCommandFailed')<{
  readonly kind: SshCommandFailureKind
  readonly sent: boolean
  readonly message: string
}> {}

export class SshCommand extends Context.Service<
  SshCommand,
  {
    readonly run: (
      host: SshHost,
      request: SshCommandRequest,
      deadlineMs: number
    ) => Effect.Effect<SshCommandAnswer, SshCommandFailed>
  }
>()('SshCommand') {}
