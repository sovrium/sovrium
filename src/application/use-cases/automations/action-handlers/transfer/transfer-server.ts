/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { buildEnvLookup, resolveEnvInString } from '../../resolve-env-vars'
import type { TransferServer } from '@/application/ports/services/file-transfer'
import type { App } from '@/domain/models/app'

/**
 * The server a `transfer` step names, read from its `sftp` or `ftp`
 * connection with the run's environment (a variable read from the secret
 * store included: the run read it before its first step). Nothing comes from
 * run data: the connection is a literal name, and every value is the
 * configuration's or the environment's.
 */

type Props = Readonly<Record<string, unknown>>

interface FileServerConnection {
  readonly name: string
  readonly type: 'sftp' | 'ftp'
  readonly props: Props
}

const isFileServer = (connection: unknown): connection is FileServerConnection => {
  const candidate = connection as { readonly type?: unknown; readonly props?: unknown } | undefined
  return (
    (candidate?.type === 'sftp' || candidate?.type === 'ftp') &&
    typeof candidate.props === 'object' &&
    candidate.props !== null
  )
}

/** The file-server connection named `name`, or `undefined`. */
const fileServerOf = (app: App, name: string): FileServerConnection | undefined =>
  ((app as { readonly connections?: readonly unknown[] }).connections ?? [])
    .filter(isFileServer)
    .find((connection) => connection.name === name)

/** The variable names a prop reads, for the message of one left unset. */
const variableOf = (written: unknown): string =>
  typeof written === 'string' ? written.replace(/^\$env\./, '') : ''

/**
 * The server of connection `name`, or why the step cannot reach it: no such
 * file-server connection, or a credential whose variable is unset (named, its
 * value never).
 */
export const transferServerOf = (
  app: App,
  name: string
): Effect.Effect<TransferServer | { readonly refusal: string }> =>
  Effect.gen(function* () {
    const connection = fileServerOf(app, name)
    if (connection === undefined) {
      return { refusal: `connection '${name}' is not an sftp or ftp connection of this app` }
    }
    const lookup = buildEnvLookup(app.env, yield* ProcessEnv)
    const read = (prop: string): string | undefined => {
      const written = connection.props[prop]
      return typeof written === 'string' ? resolveEnvInString(written, lookup) : undefined
    }
    const unset = [
      'host',
      'username',
      'password',
      'privateKey',
      'passphrase',
      'hostKeyFingerprint',
      'ca',
    ]
      .filter((prop) => typeof connection.props[prop] === 'string')
      .find((prop) => read(prop) === '')
    if (unset !== undefined) {
      return {
        refusal: `connection '${name}' reads its ${unset} from ${variableOf(connection.props[unset])}, which is not set`,
      }
    }
    const { port } = connection.props
    const server: TransferServer = {
      connection: name,
      protocol: connection.type,
      host: read('host') ?? '',
      port: typeof port === 'number' ? port : connection.type === 'sftp' ? 22 : 21,
      username: read('username') ?? '',
      password: read('password'),
      privateKey: read('privateKey'),
      passphrase: read('passphrase'),
      hostKeyFingerprint: read('hostKeyFingerprint'),
      tls: connection.props['tls'] === 'off' ? 'off' : 'required',
      ca: read('ca'),
    }
    return server
  }).pipe(Effect.withSpan('automations.transfer-server'))

/** The connection's base directory, `/` when it names none. */
export const baseDirectoryOf = (app: App, name: string): string => {
  const written = fileServerOf(app, name)?.props['baseDirectory']
  return typeof written === 'string' && written !== '' ? written : '/'
}
