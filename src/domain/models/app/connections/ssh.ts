/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  envSecret,
  hostField,
  hostKeyFingerprintField,
  portField,
  usernameField,
} from './file-transfer'

/**
 * An SSH host the `ssh/command` step runs a declared command on.
 *
 * The same identity rules as an SFTP server: every credential is an
 * environment variable, the host key fingerprint is required, and the host is
 * dialled at the address the outbound check judged. The engine never starts a
 * process on its own machine: the command runs on the declared host, through
 * that host's SSH server.
 */
export const SshPropsSchema = Schema.Struct({
  host: hostField,
  port: portField(22),
  username: usernameField,
  password: Schema.optional(
    envSecret(
      'The password, as $env.NAME (a variable read from the secret store is accepted). Give a password, a privateKey, or both.',
      'an ssh credential'
    )
  ),
  privateKey: Schema.optional(
    envSecret(
      'A private key in OpenSSH or PEM form (ed25519, ECDSA or RSA), as $env.NAME. Sovrium never generates a key.',
      'an ssh credential'
    )
  ),
  passphrase: Schema.optional(
    envSecret('The private key passphrase, as $env.NAME', 'an ssh credential')
  ),
  hostKeyFingerprint: hostKeyFingerprintField,
}).pipe(
  Schema.annotate({
    identifier: 'SshProps',
    title: 'SSH Connection Props',
    description:
      'Where an SSH server is, how to sign in, and its host key fingerprint. A password, a private key, or both.',
  }),
  Schema.check(
    Schema.makeFilter((props) =>
      props.password === undefined && props.privateKey === undefined
        ? 'an ssh connection signs in with a password, a privateKey, or both: give at least one'
        : props.passphrase !== undefined && props.privateKey === undefined
          ? "an ssh connection's passphrase unlocks its privateKey: give the privateKey too"
          : true
    )
  )
)

/** @public */
export type SshProps = Schema.Schema.Type<typeof SshPropsSchema>
