/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'

/**
 * The props every `transfer` operator shares: the connection it signs in
 * with, and the one deadline its whole exchange runs under.
 */

/** The default deadline of one transfer step, from resolving the host to the last byte. */
export const DEFAULT_TRANSFER_TIMEOUT_MS = 60_000

/** The longest deadline a transfer step may ask for. */
export const MAX_TRANSFER_TIMEOUT_MS = 600_000

/** A step path is relative to the connection's base directory, at most this long. */
export const MAX_TRANSFER_PATH_LENGTH = 1024

export const TransferConnectionPropSchema = Schema.String.pipe(
  Schema.annotate({
    description:
      'The sftp or ftp connection to sign in with (a name from app.connections[]). The connection holds the server, its identity and the credentials; the step never does.',
    examples: ['carrier-sftp'],
  }),
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/))
)

/** A remote path, relative to the connection's base directory. */
export const transferPathProp = (description: string) =>
  TemplateStringSchema.pipe(
    Schema.annotate({
      description: `${description} Relative to the connection's baseDirectory: a .. segment, a leading slash, a backslash or a control character fails the step before it connects. In an automation anyone may start, a path must be a literal: a template is refused at validate.`,
    }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TRANSFER_PATH_LENGTH))
  )

export const TransferTimeoutPropSchema = Schema.optional(
  Schema.Finite.pipe(
    Schema.annotate({
      defaultNote: '60000',
      description:
        'Milliseconds the whole step may take (1000 to 600000): resolving the host, connecting, identifying the server, signing in and the transfer, under one deadline.',
    }),
    Schema.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1000, maximum: MAX_TRANSFER_TIMEOUT_MS })
    )
  )
)

/** The literal `transfer` discriminator every operator carries. */
export const TransferTypeSchema = Schema.Literal('transfer').pipe(
  Schema.annotate({
    description: "Constant value 'transfer' for type discrimination in discriminated unions",
  })
)

/** The operator discriminator, for one of the five `transfer` operators. */
export const transferOperator = <const O extends string>(operator: O) =>
  Schema.Literal(operator).pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'transfer' action family; it decides which props the step takes",
    })
  )
