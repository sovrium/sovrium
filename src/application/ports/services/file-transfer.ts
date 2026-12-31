/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * File servers, as the `transfer` steps see them: one request to an SFTP or
 * an FTP-over-TLS server, under one deadline.
 *
 * The implementation resolves the host once, judges the address with the
 * outbound guard, identifies the server before any credential leaves (the
 * host key fingerprint for SFTP, the TLS certificate for FTP), signs in,
 * makes the one request and closes the connection, every road. Its failures
 * carry the stage they happened at and whether the request may have reached
 * the server, which is what the retry rule reads; their messages never hold a
 * credential.
 */

import { Context, Data, type Effect } from 'effect'
import type { TransferFailureStage } from '@/domain/models/app/automations/actions/transfer/transfer-path-service'

/** The server a step signs in to, its `$env.` references already read. */
export interface TransferServer {
  /** The connection's name, for the messages a reader sees. */
  readonly connection: string
  readonly protocol: 'sftp' | 'ftp'
  readonly host: string
  readonly port: number
  readonly username: string
  readonly password?: string | undefined
  readonly privateKey?: string | undefined
  readonly passphrase?: string | undefined
  /** SFTP: `SHA256:<base64>`, compared before anything is sent. */
  readonly hostKeyFingerprint?: string | undefined
  /** FTP: `required` (explicit TLS) or `off` (loopback only). */
  readonly tls: 'required' | 'off'
  /** FTP: the PEM authority the certificate must chain to; the system store when absent. */
  readonly ca?: string | undefined
}

/** One request to the server; every path is absolute and already confined. */
export type TransferRequest =
  | {
      readonly kind: 'upload'
      readonly remote: string
      readonly temporary: string
      readonly bytes: Uint8Array
      readonly replace: boolean
      /** The directories to create first, outermost first, when the step asks for it. */
      readonly createDirectories: readonly string[]
    }
  | { readonly kind: 'download'; readonly remote: string; readonly maxBytes: number }
  | { readonly kind: 'list'; readonly remote: string; readonly maxScanned: number }
  | { readonly kind: 'rename'; readonly from: string; readonly to: string }
  | { readonly kind: 'delete'; readonly remote: string }

/** One entry of a listing. */
export interface RemoteEntry {
  readonly name: string
  readonly type: 'file' | 'directory' | 'other'
  readonly size: number
  readonly modifiedAt: Date | undefined
}

export type TransferAnswer =
  | { readonly kind: 'uploaded'; readonly size: number }
  | { readonly kind: 'downloaded'; readonly bytes: Uint8Array }
  | {
      readonly kind: 'listed'
      readonly entries: readonly RemoteEntry[]
      /** More entries than `maxScanned` were in the directory. */
      readonly cut: boolean
    }
  | { readonly kind: 'done' }

/** Why a request did not complete. `sent`: the request may have reached the server. */
export class TransferFailed extends Data.TaggedError('TransferFailed')<{
  readonly stage: TransferFailureStage
  readonly sent: boolean
  readonly message: string
}> {}

export class FileTransfer extends Context.Service<
  FileTransfer,
  {
    readonly transfer: (
      server: TransferServer,
      request: TransferRequest,
      deadlineMs: number
    ) => Effect.Effect<TransferAnswer, TransferFailed>
  }
>()('FileTransfer') {}
