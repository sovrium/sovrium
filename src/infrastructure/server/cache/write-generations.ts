/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { WriteGenerations } from '@/application/ports/services/write-context'
import { logError } from '@/infrastructure/logging/logger'

/**
 * The write generations of this process: ONE clock, and the value it had at
 * each table's last write.
 *
 * A bump advances the clock by one and records its new value as the
 * generation of every table the commit wrote. A table's generation is
 * therefore still a whole number that rises with every write to it; two
 * tables' values are no longer counted separately, which nothing promised.
 *
 * Two other events move generations, both written over the same clock so a
 * table no write has touched yet moves too:
 *
 *  - a **whole-database bump** advances the clock and records its value as the
 *    database's epoch. A table's generation is the greater of its own and the
 *    epoch, so every table, written or not, moves at once. It is called when
 *    another process may have committed anything: SQLite's `data_version`
 *    moved, the PostgreSQL notice listener came back, a notice said `all`.
 *    The database is the unit, not the app: an instance serves one app's
 *    database, so the epoch moves every table this process knows of;
 *  - a **notice bump**: the tables another process's notice names move as a
 *    write of this process would, keyed by table name alone (the notice names
 *    no app).
 *
 * Held at module level, so a server a `--watch` restart replaces keeps
 * counting up, and a generation is never answered twice for two different
 * states of a table in one process. Compared only with answers of the same
 * process (one role-`all` server per database).
 */
const state = { clock: 0, epoch: 0 }

/** The clock's value at each table's last write by this process, by app and table. */
const written = new Map<string, number>()

/** The clock's value at each table's last notice from another process, by table name. */
const noticed = new Map<string, number>()

const keyOf = (appId: string, table: string): string => `${appId}\u0000${table}`

/** Advance the clock by one and answer its new value. */
const tick = (): number => {
  state.clock += 1
  return state.clock
}

/** What this process runs after each bump of its own writes. */
const bumpWatchers = new Set<() => void>()

/**
 * Run `watcher` after every bump a write of this process makes, and answer
 * the function that stops it. A server uses it to know it wrote.
 */
export const watchWriteBumps = (watcher: () => void): (() => void) => {
  bumpWatchers.add(watcher)
  return () => {
    bumpWatchers.delete(watcher)
  }
}

/**
 * The one door every bump of this process's own writes goes through: bump
 * each table (a table named twice is bumped once), tell the watchers, and
 * answer the new values (the clock's one new value, for every table of the
 * commit) with the notice owed for them. Each installed notifier is handed the
 * tables HERE, before anything is sent, so a command's closing notice names
 * them however the bump was made.
 */
const bumpOwingNotice = (
  appId: string,
  tables: readonly string[]
): { readonly bumped: ReadonlyMap<string, number>; readonly notice: Effect.Effect<void> } => {
  const named = [...new Set(tables)]
  if (named.length === 0) return { bumped: new Map(), notice: Effect.void }
  const value = tick()
  bumpWatchers.forEach((watcher) => watcher())
  named.forEach((table) => written.set(keyOf(appId, table), value))
  return {
    bumped: new Map(named.map((table) => [table, value] as const)),
    notice: notifyWrittenTables(named),
  }
}

/**
 * Bump each table and answer the new values, for a write that publishes its
 * change without the announcing scope (the AI field write-back, the seed run
 * inside the server, the erasure, the retention sweep, the attachment-URL
 * repair). In a writing command its notice leaves on its own, at once; a
 * server has no notifier and sends nothing.
 */
export const bumpWriteGenerations = (
  appId: string,
  tables: readonly string[]
): ReadonlyMap<string, number> => {
  const sends = installed.size > 0
  const { bumped, notice } = bumpOwingNotice(appId, tables)
  // The notice never fails (a lost one is logged, and the closing notice covers it).
  if (sends) Effect.runFork(notice)
  return bumped
}

/**
 * Move every table of the database at once: another process may have
 * committed to any of them. Answers the new epoch.
 */
export const bumpWholeDatabase = (): number => {
  state.epoch = tick()
  return state.epoch
}

/**
 * Move the tables another process's notice names, whatever app of this
 * process reads them. A notice naming no table moves nothing.
 */
export const bumpNoticedTables = (tables: readonly string[]): void => {
  const named = [...new Set(tables)]
  if (named.length === 0) return
  const value = tick()
  named.forEach((table) => noticed.set(table, value))
}

/** The clock's value now: it rises with every bump, whatever moved. */
export const currentWriteMoment = (): number => state.clock

/** The current generation of a table: the greater of its last write, its last notice and the epoch. */
export const currentWriteGeneration = (appId: string, table: string): number =>
  Math.max(written.get(keyOf(appId, table)) ?? 0, noticed.get(table) ?? 0, state.epoch)

/**
 * What a process that is not its database's role-`all` server does after each
 * bump: tell that server which tables it wrote (`command-write-notices.ts`).
 */
export type WriteNotifier = (tables: readonly string[]) => Effect.Effect<void, unknown>

/**
 * The notifiers installed in this process: none in a server, the command's in
 * a writing command. A set, so two writing commands sharing one process (the
 * in-process test harness) each keep their own: removing one never silences
 * the other, and each hears every bump (a table named twice costs nothing).
 */
const installed = new Set<WriteNotifier>()

/**
 * Install a notifier every later bump through {@link WriteGenerationsLive}
 * sends after its commit, and answer the function that removes THAT notifier.
 * Only a writing command installs one, for the time it writes; the server
 * never does, since it has no peer on its database.
 */
export const installWriteNotifier = (notifier: WriteNotifier): (() => void) => {
  installed.add(notifier)
  return () => {
    installed.delete(notifier)
  }
}

/**
 * Hand `tables` to each installed notifier now, and answer the sending of
 * their notices; nothing when none is installed. Never fails: a notice that
 * could not be sent is logged with its cause and dropped, and the command's
 * closing notice names the table again.
 */
export const notifyWrittenTables = (tables: readonly string[]): Effect.Effect<void> => {
  if (installed.size === 0 || tables.length === 0) return Effect.void
  // Called here, not when the answer is run: each notifier remembers the tables at once.
  const notices = [...installed].map((notifier) => notifier(tables))
  return Effect.forEach(
    notices,
    (notice) =>
      notice.pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[write-generations] a write notice could not be sent', cause))
        ),
        Effect.ignoreCause
      ),
    { discard: true }
  )
}

/**
 * The live write generations. Part of `TableLive`, beside the change feed it
 * orders. Its bump runs after each commit, before the write is announced; in
 * a writing command the installed notifier's notice follows it at once.
 */
export const WriteGenerationsLive = Layer.succeed(WriteGenerations, {
  bump: (appId, tables) =>
    Effect.suspend(() => {
      const { bumped, notice } = bumpOwingNotice(appId, tables)
      return Effect.as(notice, bumped)
    }),
  current: (appId, table) => Effect.sync(() => currentWriteGeneration(appId, table)),
})
