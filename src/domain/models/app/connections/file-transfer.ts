/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * File-server connections: where an SFTP or FTPS server is and how to sign
 * in to it, read by the `transfer` steps.
 *
 * Every credential is an environment variable, never a literal: the config
 * file is committed, reviewed and mirrored. The host comes from the config or
 * the environment, never from run data, and the server is identified before
 * anything is sent: an SFTP server by its host key fingerprint, an FTPS server
 * by its TLS certificate.
 */

/** An environment variable reference: `$env.NAME`. */
const ENV_REFERENCE = /^\$env\.[A-Z][A-Z0-9_]*$/

/** A host name, an IPv4 or bracket-free IPv6 literal, or `$env.NAME`. */
const HOST = /^(\$env\.[A-Z][A-Z0-9_]*|[A-Za-z0-9.-]{1,253}|[0-9A-Fa-f:]{2,39})$/

/** An absolute directory on the server. */
const BASE_DIRECTORY = /^\/[^\0\r\n\\]*$/

/** A host written as this machine: the only hosts clear-text FTP may reach. */
export const LOOPBACK_HOST_LITERALS = ['localhost', '127.0.0.1', '::1'] as const

export const envSecret = (description: string, credential = 'a file-server credential') =>
  Schema.String.pipe(
    Schema.annotate({ description, examples: ['$env.PARTNER_SFTP_PASSWORD'] }),
    Schema.check(
      Schema.isPattern(ENV_REFERENCE, {
        message: `${credential} must be an $env. reference (e.g. $env.PARTNER_SFTP_PASSWORD), never a literal: the config file is committed and mirrored`,
      })
    )
  )

export const hostField = Schema.String.pipe(
  Schema.annotate({
    description:
      'The server: a host name, an IP address, or $env.NAME. It is resolved once per step and the connection is made to the address the outbound guard judged; a private, loopback or link-local address is refused unless the operator lists it in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS.',
    examples: ['sftp.carrier.example', '$env.CARRIER_SFTP_HOST'],
  }),
  Schema.check(Schema.isPattern(HOST))
)

export const portField = (defaultPort: number) =>
  Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        defaultNote: String(defaultPort),
        description: `The server's port (1 to 65535), ${String(defaultPort)} when left out`,
      }),
      Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 65_535 }))
    )
  )

export const usernameField = Schema.String.pipe(
  Schema.annotate({
    description: 'The account to sign in as: a literal name or $env.NAME',
    examples: ['acme-orders', '$env.CARRIER_SFTP_USER'],
  }),
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(256))
)

const baseDirectoryField = Schema.optional(
  Schema.String.pipe(
    Schema.annotate({
      defaultNote: '/',
      description:
        'The directory every step path is relative to, an absolute path on the server. A step path cannot leave it: a .. segment, a leading slash, a backslash or a control character fails the step before it connects.',
      examples: ['/inbox', '/exports/acme'],
    }),
    Schema.check(Schema.isPattern(BASE_DIRECTORY), Schema.isMaxLength(1024))
  )
)

/** The server's host key fingerprint, required: there is no trust-on-first-use. */
export const hostKeyFingerprintField = Schema.String.pipe(
  Schema.annotate({
    description:
      "The server's host key fingerprint, SHA256: followed by its base64 (what ssh-keygen -lf prints), or $env.NAME: the one of the host key type the server negotiates (most servers offer ed25519). Required: a server presenting another key fails the step before the username or a credential is sent. There is no trust-on-first-use.",
    examples: ['SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk'],
  }),
  Schema.check(
    Schema.isPattern(/^(SHA256:[A-Za-z0-9+/]{43}=?|\$env\.[A-Z][A-Z0-9_]*)$/, {
      message:
        "a hostKeyFingerprint must be SHA256: followed by the key's base64 digest (as ssh-keygen -lf prints it), or an $env. reference",
    })
  )
)

// ─── SFTP ───────────────────────────────────────────────────────────────────

export const SftpPropsSchema = Schema.Struct({
  host: hostField,
  port: portField(22),
  username: usernameField,
  password: Schema.optional(
    envSecret(
      'The password, as $env.NAME (a variable read from the secret store is accepted). Give a password, a privateKey, or both.'
    )
  ),
  privateKey: Schema.optional(
    envSecret(
      'A private key in OpenSSH or PEM form (ed25519, ECDSA or RSA), as $env.NAME. Sovrium never generates a key.'
    )
  ),
  passphrase: Schema.optional(envSecret('The private key passphrase, as $env.NAME')),
  hostKeyFingerprint: hostKeyFingerprintField,
  baseDirectory: baseDirectoryField,
}).pipe(
  Schema.annotate({
    identifier: 'SftpProps',
    title: 'SFTP Connection Props',
    description:
      'Where an SFTP server is, how to sign in, and its host key fingerprint. A password, a private key, or both.',
  }),
  Schema.check(
    Schema.makeFilter((props) =>
      props.password === undefined && props.privateKey === undefined
        ? 'an sftp connection signs in with a password, a privateKey, or both: give at least one'
        : props.passphrase !== undefined && props.privateKey === undefined
          ? "an sftp connection's passphrase unlocks its privateKey: give the privateKey too"
          : true
    )
  )
)

// ─── FTP over TLS ───────────────────────────────────────────────────────────

export const FtpPropsSchema = Schema.Struct({
  host: hostField,
  port: portField(21),
  username: usernameField,
  password: envSecret(
    'The password, as $env.NAME (a variable read from the secret store is accepted)'
  ),
  tls: Schema.optional(
    Schema.Literals(['required', 'off']).pipe(
      Schema.annotate({
        defaultNote: 'required',
        description:
          'required: explicit TLS (AUTH TLS, then PROT P on every transfer), the certificate verified before the password is sent. off: clear text, accepted only for a host written localhost, 127.0.0.1 or ::1 and reached on this machine.',
      })
    )
  ),
  ca: Schema.optional(
    envSecret(
      "The certificate authority (PEM) the server's certificate must chain to, as $env.NAME; the system's trusted authorities when left out"
    )
  ),
  baseDirectory: baseDirectoryField,
}).pipe(
  Schema.annotate({
    identifier: 'FtpProps',
    title: 'FTP Connection Props',
    description: 'Where an FTP server is, how to sign in, and its TLS requirement.',
  }),
  Schema.check(
    Schema.makeFilter((props) =>
      props.tls === 'off' && !(LOOPBACK_HOST_LITERALS as readonly string[]).includes(props.host)
        ? `an ftp connection with tls: off may only name a host written ${LOOPBACK_HOST_LITERALS.join(', ')}: clear-text FTP would send the password readable across the network`
        : true
    )
  )
)

/** @public */
export type SftpProps = Schema.Schema.Type<typeof SftpPropsSchema>
/** @public */
export type FtpProps = Schema.Schema.Type<typeof FtpPropsSchema>
