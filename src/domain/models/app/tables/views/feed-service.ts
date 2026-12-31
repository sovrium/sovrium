/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the engine reads off a view's `feed`: which feeds an app declares, the
 * value of a feed's key in the environment, and why that value refuses the
 * boot. Pure: the environment is a parameter.
 */

import { breaksSecretRule, SECRET_MIN_LENGTH } from '@/domain/kernel/config-parsing/secret-rule'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { type ViewFeed } from './feed'
import { findViewByKey } from './view-read-service'
import type { App } from '@/domain/models/app'

type Env = Readonly<Record<string, string | undefined>>

/** One declared feed: its table, its view and the feed itself. */
export interface DeclaredViewFeed {
  readonly tableName: string
  readonly viewId: string
  readonly feed: ViewFeed
}

/** Every feed the app declares, in declaration order. */
export const declaredViewFeeds = (app: Pick<App, 'tables'>): readonly DeclaredViewFeed[] =>
  (app.tables ?? []).flatMap((table) =>
    (table.views ?? []).flatMap((view) =>
      view.feed === undefined
        ? []
        : [{ tableName: table.name, viewId: String(view.id), feed: view.feed }]
    )
  )

/** The variable a feed's key names (`$env.NAME` → `NAME`). */
export const feedKeyVariable = (feed: ViewFeed): string => feed.key.slice('$env.'.length)

/**
 * The key's value, or `undefined` when the variable is unset or blank: then
 * the feed answers 404, as one that was never declared. Read as every `$env`
 * reference is: a variable the app's `env` declares, or its default when the
 * environment leaves it unset, and never the environment itself.
 */
export const feedKeyValue = (
  feed: ViewFeed,
  app: Pick<App, 'env'>,
  env: Env
): string | undefined => {
  const name = feedKeyVariable(feed)
  const value = buildEnvLookup(app.env, env)[name] ?? ''
  return value === '' ? undefined : value
}

/** The formats a feed answers: its own list, `csv` alone by default. */
export const feedFormats = (feed: ViewFeed): NonNullable<ViewFeed['formats']> =>
  feed.formats ?? ['csv']

/**
 * Why a feed key refuses the boot, or `undefined`: a value shorter than
 * {@link SECRET_MIN_LENGTH} characters (the shared secret rule) could be guessed. The sentence
 * names the variable, never its value or its length.
 */
export const viewFeedKeyRefusal = (
  app: Pick<App, 'tables' | 'env'>,
  env: Env
): string | undefined =>
  declaredViewFeeds(app)
    .map(({ feed }) => ({ feed, value: feedKeyValue(feed, app, env) }))
    .filter(({ value }) => value !== undefined && breaksSecretRule(value))
    .map(
      ({ feed }) =>
        `${feedKeyVariable(feed)} is too short to key a view's feed: give it at least ${String(SECRET_MIN_LENGTH)} characters.`
    )[0]

type Table = NonNullable<App['tables']>[number]
type View = NonNullable<Table['views']>[number]

/**
 * The table a feed address names: its id or its name, as every table route
 * reads it, or else its database name (`workshop_registrations` for
 * `Workshop Registrations`), which needs no space in a spreadsheet formula.
 * The feed address is the only one that reads the database name; the config
 * refuses two tables deriving one.
 */
export const findFeedTable = (
  tables: readonly Table[] | undefined,
  key: string
): Table | undefined =>
  findTableByIdOrName(tables, key) ??
  tables?.find((table) => table.name !== key && sanitizeTableName(table.name) === key)

/** A feed an address resolves to: its table, its view, and the feed. */
export interface ResolvedViewFeed {
  readonly table: Table
  readonly view: View
  readonly feed: ViewFeed
  /** The feed's own key, whatever spelling of its table or view reached it. */
  readonly budgetKey: string
}

/**
 * The one budget every refused feed request from a client address counts
 * against, whichever feed it named or failed to name. The leading control
 * character keeps it apart from every feed's own key (`table\u0000view`).
 */
export const feedRefusalBudgetKey = (clientKey: string): string => `\u0001refused\u0000${clientKey}`

/** The feed a table key and a view key name, whatever their spelling, or `undefined`. */
export const resolveViewFeed = (
  app: Pick<App, 'tables'>,
  tableKey: string,
  viewKey: string
): ResolvedViewFeed | undefined => {
  const table = findFeedTable(app.tables, tableKey)
  const view = table === undefined ? undefined : findViewByKey(table.views, viewKey)
  if (table === undefined || view === undefined || view.feed === undefined) return undefined
  return { table, view, feed: view.feed, budgetKey: `${table.name}\u0000${String(view.id)}` }
}

/** The reads one feed answers in a minute, and the refusals one client address gets. */
export const FEED_READS_PER_MINUTE = 60

const FEED_WINDOW_MS = 60_000

/** Per feed, the instants of its reads in the trailing minute. */
export type FeedReadWindows = ReadonlyMap<string, readonly number[]>

/** A read admitted, or refused with the seconds until the oldest read leaves the minute. */
export type FeedReadVerdict =
  { readonly admitted: true } | { readonly admitted: false; readonly retryAfterSeconds: number }

/**
 * Count one read of the feed `key` at `nowMs`: admitted while the feed holds
 * fewer than {@link FEED_READS_PER_MINUTE} reads in the trailing minute, and
 * then recorded; refused otherwise, and NOT recorded, so a caller who keeps
 * asking does not push the window forward. Every key with no read left in the
 * minute is forgotten, so the windows hold the feeds read in the past minute,
 * at most one per declared feed, plus one per client address refused in it.
 */
export const countFeedRead = (
  windows: FeedReadWindows,
  key: string,
  nowMs: number
): readonly [FeedReadVerdict, FeedReadWindows] => {
  const live = new Map(
    [...windows]
      .map(([name, reads]) => [name, reads.filter((at) => nowMs - at < FEED_WINDOW_MS)] as const)
      .filter(([, reads]) => reads.length > 0)
  )
  const reads = live.get(key) ?? []
  if (reads.length >= FEED_READS_PER_MINUTE) {
    const oldest = Math.min(...reads)
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + FEED_WINDOW_MS - nowMs) / 1000))
    return [{ admitted: false, retryAfterSeconds }, live]
  }
  return [{ admitted: true }, new Map([...live, [key, [...reads, nowMs]]])]
}
