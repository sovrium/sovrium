/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { isValidEmail } from '@/domain/kernel/sanitize/email-validation'

/**
 * A view published as a live file a spreadsheet reads: Google Sheets'
 * `IMPORTDATA`, Excel's Power Query "From Web", LibreOffice's "Link to
 * External Data". The spreadsheet refreshes it on its own schedule.
 *
 * The address carries its key, because a spreadsheet cannot send a header.
 * The key is an environment variable, never a literal: the config is
 * committed. The rows are what the `readAs` account's own export of the view
 * holds, her row rules, field permissions and masks included.
 */

/** The formats a feed can answer. */
export const VIEW_FEED_FORMATS = ['csv', 'xlsx'] as const

export const ViewFeedSchema = Schema.Struct({
  readAs: Schema.String.pipe(
    Schema.annotate({
      description:
        "The email address of the account the feed reads as: its rows and columns are the ones that account's export of the view holds, with its row rules, field permissions and masks. A missing or banned account makes the feed answer 404. Give the feed an account of its own.",
      examples: ['feeds@acme.example'],
    }),
    // A literal account address, never a template (the same rule as an
    // automation's `runAs`).
    Schema.check(
      Schema.makeFilter((v: string) =>
        isValidEmail(v) && !v.includes('{') && !v.includes('}')
          ? undefined
          : "a feed's readAs must be a literal account email address, never a template: who a feed reads as is not chosen by its caller"
      )
    )
  ),
  key: Schema.String.pipe(
    Schema.annotate({
      description:
        'The secret in the feed address, as $env.NAME. Its value must be at least 32 characters, or the boot is refused naming the variable. Unset, the feed answers 404; a new value moves the feed to a new address.',
      examples: ['$env.REGISTRATIONS_FEED_KEY'],
    }),
    Schema.check(
      Schema.isPattern(/^\$env\.[A-Z][A-Z0-9_]*$/, {
        message:
          "a feed's key must be an $env. reference (e.g. $env.ORDERS_FEED_KEY), never a literal: the address grants reading, and the config is committed and mirrored",
      })
    )
  ),
  formats: Schema.optional(
    Schema.Array(Schema.Literals(VIEW_FEED_FORMATS)).pipe(
      Schema.annotate({
        defaultNote: '[csv]',
        description:
          'The files the feed answers: csv at feed.csv, xlsx at feed.xlsx. A format not listed answers 404.',
      }),
      Schema.check(
        Schema.isMinLength(1),
        Schema.makeFilter((formats) =>
          new Set(formats).size === formats.length ? true : 'a feed lists each format once'
        )
      )
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ViewFeed',
    title: 'View Feed',
    description:
      'Publish the view at /api/tables/{table}/views/{view}/feed.csv?key=… (and feed.xlsx), a live file a spreadsheet links to and refreshes. The address is a secret: whoever has it reads what readAs reads.',
    examples: [
      {
        readAs: 'feeds@acme.example',
        key: '$env.REGISTRATIONS_FEED_KEY',
        formats: ['csv', 'xlsx'],
      },
    ],
  })
)

export type ViewFeed = Schema.Schema.Type<typeof ViewFeedSchema>
