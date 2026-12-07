/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from a table (`tables[]` and every node under it), and what
 * replaces each.
 *
 * Each entry is the pattern of the node that held the key (`tables[N]`,
 * `tables[N].fields[M]`, `tables[N].views[M]`…) and, for each key removed
 * there, the sentence that names its replacement. The decoder refuses the key
 * as excess; this module only supplies the sentence appended to that refusal.
 *
 * `allowForceDelete` was never read: no per-table force-delete endpoint
 * exists, and the hard delete that ships (`?permanent=true` on a record's
 * `DELETE`) is decided by the caller's role alone.
 *
 * `activityLog` turned a table's activity trail off, the workaround for
 * entries that held whole rows. Every table is now logged, each entry holding
 * only what changed.
 *
 * An AI field's `model` is the operator's `AI_MODEL`: no field type takes a
 * `model` any more, so the sentence is said of every field that carries one.
 *
 * `comments.spamProtection.honeypot` and `rateLimitPerIp` could weaken the
 * protection every guest thread carries; both are now always on.
 *
 * A materialized view's `refreshOnMigration` and `refresh.concurrently` chose
 * what the engine now always does: a migration that changes a view recreates
 * it with fresh rows, and a view naming its `refresh.key` is recomputed
 * without blocking its readers.
 *
 * `postgres.accessMethods` placed chosen tables in a table access method; the
 * operator's `DATABASE_TABLE_ACCESS_METHOD` now names one method for every
 * table the engine creates. The block has no module of its own, and its guide
 * row sits with the tables', so its sentence lives here.
 *
 * A webhook's `retry.backoff`, `initialDelay` and `maxDelay` gave way to one
 * policy: exponential backoff with full jitter, or the `Retry-After` a busy
 * receiver names, at most an hour.
 *
 * A categorize, extract, sentiment, tag or translate field no longer takes
 * `temperature` or `maxTokens`: a structured answer is always asked with
 * temperature 0 and a budget sized from what it asks for.
 *
 * `indexed` and `indexes` gave a table hand-made indexes: the engine now
 * derives them from how the app reads the table, and only uniqueness stays
 * declared, under the table's `unique`.
 *
 * `aiAccess` opened a table to AI clients over MCP. An AI client connected
 * to an account now does what that account can do, so every table it may use
 * is a tool, under the table's `permissions` and field rules.
 *
 * A single-select field's removed keys keep their own module
 * (`fields/field-types/selection/removed-keys.ts`), asked before this one.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/** One table of `tables[]`. */
const TABLE_PATH = /^tables\[\d+\]$/

/** One field of one table. */
const FIELD_PATH = /^tables\[\d+\]\.fields\[\d+\]$/

/** Keys removed from a table or a node under it. */
const REMOVED_IN_TABLES: readonly RemovedOnNode[] = [
  [
    TABLE_PATH,
    new Map([
      [
        'aiAccess',
        "`aiAccess` has been removed from tables: an AI client connected over MCP now does exactly what its signed-in user can do, so every table that user may read or change is a tool, under the table's `permissions` and field rules. Delete the key. To keep a table from someone's AI client, keep it from their role in `permissions`.",
      ],
      [
        'allowForceDelete',
        '`allowForceDelete` has been removed from a table: nothing ever read it. Delete the key. A record is erased for good with `DELETE` and `?permanent=true`, which only an admin may send, on every table.',
      ],
      [
        'activityLog',
        '`activityLog` has been removed from a table: every table is now logged, and each activity entry holds only the fields a write changed, so a busy table no longer needs its trail turned off. Delete the key.',
      ],
      [
        'indexes',
        "`indexes` has been removed from a table: the engine indexes the table from how the app reads it (its views, data sources, row rules and retention). Move a unique entry to the table's `unique` with the same `fields`, `where` and `name`, so its index keeps its name; describe a read an outside client makes as a view; delete any other entry. An index already in the database is never dropped: `sovrium advise --database` names each one a derived index now covers.",
      ],
    ]),
  ],
  [
    FIELD_PATH,
    new Map([
      [
        'model',
        '`model` has been removed from AI fields: every AI field calls the model the operator sets in `AI_MODEL`. Delete the key and set the variable on the server.',
      ],
      [
        'indexed',
        "`indexed` has been removed from fields: the engine derives a table's indexes from how the app reads it, and indexes a field when a view, a data source, a row rule or the retention sweep compares it or sorts on it. Delete the key. An index already in the database is never dropped: `sovrium advise --database` names each one a derived index now covers.",
      ],
    ]),
  ],
  [
    /^tables\[\d+\]\.views\[\d+\]$/,
    new Map([
      [
        'refreshOnMigration',
        '`refreshOnMigration` has been removed from a view: every migration that changes a materialized view or a table it reads now recreates it with fresh rows. Delete the key; `refresh.schedule` and `sovrium refresh` still recompute it between migrations.',
      ],
    ]),
  ],
  [
    /^tables\[\d+\]\.views\[\d+\]\.refresh$/,
    new Map([
      [
        'concurrently',
        "`concurrently` has been removed from a view's `refresh`: a materialized view that names its `refresh.key` is now always recomputed without blocking its readers. Delete the key, and keep or add `key`.",
      ],
    ]),
  ],
  [
    /^postgres$/,
    new Map([
      [
        'accessMethods',
        '`accessMethods` has been removed from the `postgres` block: set `DATABASE_TABLE_ACCESS_METHOD` on the server, which places every table the engine creates in that method. Tables created before keep the method they have. Delete the key.',
      ],
    ]),
  ],
  [
    /^tables\[\d+\]\.comments\.spamProtection$/,
    new Map([
      [
        'honeypot',
        '`honeypot` has been removed from `comments.spamProtection`: every guest comment form now carries the honeypot, always on. Delete the key; `maxLinksBeforeModeration` and `blockedWords` stay.',
      ],
      [
        'rateLimitPerIp',
        '`rateLimitPerIp` has been removed from `comments.spamProtection`: guest comments now take at most five comments a minute from one address, always. Delete the key; `maxLinksBeforeModeration` and `blockedWords` stay.',
      ],
    ]),
  ],
  [
    /^tables\[\d+\]\.webhooks\[\d+\]\.retry$/,
    new Map([
      [
        'backoff',
        "`backoff` has been removed from a webhook's `retry`: every retry now follows exponential backoff with full jitter (a random share of one, two, four… up to sixty seconds), or waits the `Retry-After` a busy receiver names, at most one hour. Keep `maxAttempts` and delete the key.",
      ],
      [
        'initialDelay',
        "`initialDelay` has been removed from a webhook's `retry`: the first retry now waits a random share of one second, or the `Retry-After` a busy receiver names. Keep `maxAttempts` and delete the key.",
      ],
      [
        'maxDelay',
        "`maxDelay` has been removed from a webhook's `retry`: a retry now waits at most sixty seconds, or the `Retry-After` a busy receiver names, at most one hour. Keep `maxAttempts` and delete the key.",
      ],
    ]),
  ],
  [
    FIELD_PATH,
    new Map([
      [
        'temperature',
        '`temperature` has been removed from the categorize, extract, sentiment, tag and translate fields: each is always asked with temperature 0, so the same record gets the same answer. Only an `ai-generate` or `ai-summary` field takes it; delete the key.',
      ],
      [
        'maxTokens',
        '`maxTokens` has been removed from the categorize, extract, sentiment, tag and translate fields: each is always asked with temperature 0 and an answer budget sized from what it asks for. Only an `ai-generate` or `ai-summary` field takes it; delete the key.',
      ],
    ]),
  ],
]

/**
 * The migration message for a key removed from a table, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `tables[0].fields[2]`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedTablesKey = (path: string, key: string): string | undefined =>
  REMOVED_IN_TABLES.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(key)

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_TABLES_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_TABLES.flatMap(([, removed]) => [...removed.entries()])
