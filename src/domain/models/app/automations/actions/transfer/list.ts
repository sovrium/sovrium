/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'
import {
  TransferConnectionPropSchema,
  TransferTimeoutPropSchema,
  TransferTypeSchema,
  transferOperator,
  transferPathProp,
} from './shared'

/** The most entries one listing may answer. */
export const MAX_TRANSFER_LIST_ENTRIES = 10_000

/**
 * `transfer/list` — one directory's entries, sorted by name.
 *
 * With `state/filterNew` keyed on `path` and a `cron` trigger, it is a
 * new-file trigger.
 */
export const TransferListActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: TransferTypeSchema,
  operator: transferOperator('list'),
  props: Schema.Struct({
    connection: TransferConnectionPropSchema,
    path: Schema.optional(
      transferPathProp(
        "The directory to list; the connection's baseDirectory itself when left out."
      )
    ),
    pattern: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description:
            'Keep the entries whose name matches: * stands for any run of characters, ? for one, every other character for itself',
          examples: ['*.csv', 'report-????-??-??.xml'],
        }),
        Schema.check(
          Schema.isMinLength(1),
          Schema.isMaxLength(200),
          Schema.isPattern(/^[^/\\\0]+$/)
        )
      )
    ),
    maxEntries: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '1000',
          description:
            'The most entries answered (1 to 10000), the first ones by name; the output then says truncated: true',
        }),
        Schema.check(
          Schema.isInt(),
          Schema.isBetween({ minimum: 1, maximum: MAX_TRANSFER_LIST_ENTRIES })
        )
      )
    ),
    timeout: TransferTimeoutPropSchema,
  }).pipe(
    Schema.annotate({
      description: 'The connection, the directory, a name pattern and how many entries to answer.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'TransferListAction',
    title: 'Transfer List Action',
    description:
      "List one directory of an SFTP or FTPS server: each entry's name, path, kind, size and date",
  })
)

/** @public */
export type TransferListAction = Schema.Schema.Type<typeof TransferListActionSchema>
