/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { InMemoryActionBaseFields } from '../base'

/**
 * Crypto Hash Action (type: crypto, operator: hash)
 *
 * Compute a cryptographic hash of the input string.
 * Supports MD5, SHA-256, and SHA-512 algorithms with hex or base64 encoding.
 */
export const CryptoHashActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('crypto').pipe(
    Schema.annotate({
      description: "Constant value 'crypto' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('hash').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'crypto' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    /** Input string to hash */
    input: TemplateStringSchema.pipe(
      Schema.annotate({
        description: 'Input string to hash (supports template variables)',
      })
    ),

    /** Hash algorithm */
    algorithm: Schema.Literals(['md5', 'sha256', 'sha512']).pipe(
      Schema.annotate({
        description: 'Hash algorithm: md5, sha256, or sha512',
      })
    ),

    /** Output encoding */
    encoding: Schema.optional(
      Schema.Literals(['hex', 'base64']).pipe(
        Schema.annotate({
          description: 'Output encoding: hex (default) or base64',
        })
      )
    ),
  }).annotate({
    description: 'What to hash, with which algorithm, and how the result is encoded.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'CryptoHashAction',
    title: 'Crypto Hash Action',
    description: 'Compute a cryptographic hash of the input string',
  })
)

/** @public */
export type CryptoHashAction = Schema.Schema.Type<typeof CryptoHashActionSchema>
