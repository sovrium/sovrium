/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The `code` kind of a read model: TypeScript for what the `query` kind cannot
 * say, run on a READ-ONLY bridge.
 *
 * The bridge reads records as the reader, through the same read plan as the
 * records API, so code can never answer a value the reader could not read.
 * Anything but a record read (a write, an `http` call, an AI call, an email, a
 * connection or another automation) is refused and fails the run, naming the
 * action. `reads` is a CHECK, never a grant: a run that reads a table `reads`
 * does not name fails, naming the table.
 *
 * Deliberately absent, because the engine owns them: a timeout, a cache or
 * freshness key, a worker setting. Each run gets a fresh worker and the
 * engine's own time ceiling; its answer is cached until a write reaches a
 * table it read.
 */

/** The keys of a `code` read model, beside the name, description and params every read model has. */
export const readModelCodeFields = {
  reads: Schema.Array(
    Schema.String.pipe(
      Schema.annotate({ description: 'A table name, spelled as declared in tables' }),
      Schema.check(Schema.isMinLength(1))
    )
  ).pipe(
    Schema.annotate({
      description:
        'The tables the code reads. Checked against what each run actually read: reading any other table fails the run, naming it. A reader who may read none of them gets a 404',
      examples: [['accounts', 'tickets', 'invoices']],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  code: Schema.String.pipe(
    Schema.annotate({
      description:
        'TypeScript source of a named `execute(context)` function returning a list of rows, or one row. `context.params` holds the checked params and `context.actions.record` reads records as the reader (`list`, `read`, `aggregate`). Every other action is refused and fails the run. Type-checked when the app starts',
    }),
    Schema.check(Schema.isMinLength(1))
  ),
} as const
