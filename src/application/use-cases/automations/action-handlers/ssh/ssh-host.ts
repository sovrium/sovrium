/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { buildEnvLookup, resolveEnvInString } from '../../resolve-env-vars'
import type { SshHost } from '@/application/ports/services/ssh-command'
import type { App } from '@/domain/models/app'

/**
 * The host an `ssh/command` step names, read from its `ssh` connection with
 * the run's environment (a variable read from the secret store included: the
 * run read it before its first step). Nothing comes from run data: the
 * connection is a literal name, and every value is the configuration's or
 * the environment's.
 */

type Props = Readonly<Record<string, unknown>>

interface SshConnection {
  readonly name: string
  readonly props: Props
}

const isSshConnection = (connection: unknown): connection is SshConnection => {
  const candidate = connection as { readonly type?: unknown; readonly props?: unknown } | undefined
  return (
    candidate?.type === 'ssh' && typeof candidate.props === 'object' && candidate.props !== null
  )
}

const CREDENTIAL_PROPS = [
  'host',
  'username',
  'password',
  'privateKey',
  'passphrase',
  'hostKeyFingerprint',
] as const

/**
 * The host of connection `name`, or why the step cannot reach it: no such
 * `ssh` connection, or a value whose variable is unset (named, its value
 * never).
 */
export const sshHostOf = (
  app: App,
  name: string
): Effect.Effect<SshHost | { readonly refusal: string }> =>
  Effect.gen(function* () {
    const connection = ((app as { readonly connections?: readonly unknown[] }).connections ?? [])
      .filter(isSshConnection)
      .find((candidate) => candidate.name === name)
    if (connection === undefined) {
      return { refusal: `connection '${name}' is not an ssh connection of this app` }
    }
    const lookup = buildEnvLookup(app.env, yield* ProcessEnv)
    const read = (prop: string): string | undefined => {
      const written = connection.props[prop]
      return typeof written === 'string' ? resolveEnvInString(written, lookup) : undefined
    }
    const unset = CREDENTIAL_PROPS.filter(
      (prop) => typeof connection.props[prop] === 'string'
    ).find((prop) => read(prop) === '')
    if (unset !== undefined) {
      const written = String(connection.props[unset]).replace(/^\$env\./, '')
      return {
        refusal: `connection '${name}' reads its ${unset} from ${written}, which is not set`,
      }
    }
    const { port } = connection.props
    const host: SshHost = {
      connection: name,
      host: read('host') ?? '',
      port: typeof port === 'number' ? port : 22,
      username: read('username') ?? '',
      password: read('password'),
      privateKey: read('privateKey'),
      passphrase: read('passphrase'),
      hostKeyFingerprint: read('hostKeyFingerprint') ?? '',
    }
    return host
  }).pipe(Effect.withSpan('automations.ssh-host'))
