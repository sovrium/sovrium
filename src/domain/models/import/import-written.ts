/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The part of the import report that says what reached the disk. Every other
 * part is the same on a dry run; this one is there only with `--write`.
 */

const strict = { strictKeys: true, title: 'sovrium:strict-keys' } as const

const count = (description: string) =>
  Schema.Int.annotate({ description }).check(Schema.isGreaterThanOrEqualTo(0))

/** What `--write` wrote, and what `--apply` seeded. */
export const importWrittenSchema = Schema.Struct({
  config: Schema.optional(
    Schema.String.annotate({
      description: 'The root file of a YAML or JSON config, when the import changed it',
    })
  ),
  files: Schema.optional(
    Schema.Array(Schema.String).annotate({
      description:
        'Every other file of the config written, relative to its folder: one per table, page, form, automation or connection added to a YAML one, a file that holds a list or a table of the app, `import.yaml`, each library connection and `.env.example`; absent when there is none',
      examples: [['config/tables/contacts.yaml', 'config/pages/contacts.yaml']],
    })
  ),
  sidecars: Schema.Array(Schema.String).annotate({
    description: 'The sidecar files written beside a TypeScript config, which is never edited',
    examples: [['tables/deals.table.json', 'automations/weekly-digest.automation.json']],
  }),
  importLines: Schema.Array(Schema.String).annotate({
    description: 'The lines to add to a TypeScript config so it reads the sidecars',
  }),
  seedFiles: Schema.Array(Schema.String).annotate({
    description:
      'The seed files written, `seed/import/<table>.yaml` or `seed/import/<table>.jsonl`, in a folder the import adds to `.gitignore`',
  }),
  assets: count('The attachments copied into `seed/import/assets/`'),
  gitignore: Schema.Array(Schema.String).annotate({
    description:
      'The entries the import added to the project `.gitignore` (`seed/import/`, `.sovrium-imports/`); empty when they were already there',
  }),
  unchanged: Schema.Boolean.annotate({
    description: 'True when every file already held exactly these bytes, so nothing was written',
  }),
  applied: Schema.optional(
    Schema.Array(
      Schema.Struct({
        table: Schema.String.annotate({ description: 'The table seeded' }),
        inserted: count('Rows inserted'),
        updated: count('Existing rows whose values changed'),
        unchanged: count('Existing rows left as they were'),
      }).annotate({ ...strict })
    ).annotate({ description: 'What `--apply` seeded, per table; absent without `--apply`' })
  ),
}).annotate({
  ...strict,
  identifier: 'ImportWritten',
  description: 'What `--write` wrote; absent on a dry run',
})
