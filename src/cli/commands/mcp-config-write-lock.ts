/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One writer at a time per project, across processes: the lock that makes the
 * digest check and the write ONE step.
 *
 * `sovrium op`, the stdio server of an AI tool and the desktop app can all
 * write the same configuration, each from its own process. The writer checks
 * that the file still has the digest the change was planned on, then writes;
 * two writers whose checks both ran before either wrote would both answer
 * `done` while the second overwrote the first. Holding this lock from the check
 * to the rename closes that gap for every writer that takes it.
 *
 * ## The lock is a file beside the root configuration
 *
 * `.sovrium-write.lock`, created with `O_CREAT|O_EXCL` (which no two processes
 * can both win and which never follows a link) and removed on release. It sits
 * in the root file's own directory rather than in a lock or data directory,
 * because those move with environment variables that two writers of the same
 * project need not share; the project's directory is the one place every
 * writer of it already reaches. One lock covers every file of the graph, the
 * `$ref` partials included: any write into the project waits for any other.
 *
 * ## A crashed holder does not block the project
 *
 * The file names its holder (pid, host, when). A waiter that finds a holder on
 * this host whose process is gone, or a lock older than {@link STALE_AFTER_MS}
 * whichever host wrote it, breaks it. Breaking is itself serialised by a
 * second exclusive file, and re-reads the lock before removing it, so two
 * waiters that both saw the same dead holder cannot remove a lock a third has
 * just taken.
 *
 * ## Waiting is bounded
 *
 * A waiter gives up after {@link WAIT_MS} with {@link ConfigWriteBusy}, which
 * the writer turns into a refusal that writes nothing and says to call again.
 */

import { randomUUID } from 'node:crypto'
import { open, readFile, stat, unlink } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Data, Effect } from 'effect'
import { withinOneChange } from './app-prelude-record-counts'

/** The lock's name, in the root configuration's directory. */
export const WRITE_LOCK_NAME = '.sovrium-write.lock'

/** How long a writer waits for another before refusing. */
const WAIT_MS = 30_000

/** A lock this old is broken whoever holds it: a write takes seconds, never minutes. */
const STALE_AFTER_MS = 10 * 60_000

/** A break in progress this old was abandoned by a waiter that crashed mid-break. */
const BREAK_STALE_AFTER_MS = 10_000

/** Another writer held the project for longer than a writer waits. */
export class ConfigWriteBusy extends Data.TaggedError('ConfigWriteBusy')<{
  /** The pid the lock names, when it could be read. */
  readonly holder: number | undefined
}> {}

/** The lock file could not be created for a reason other than being held. */
export class ConfigWriteLockFailed extends Data.TaggedError('ConfigWriteLockFailed')<{
  readonly cause: unknown
}> {}

/** What a holder writes into the lock. */
interface Holder {
  readonly pid: number
  readonly host: string
  readonly token: string
}

/** A lock this process holds, released by its token. */
interface Held {
  readonly path: string
  readonly token: string
}

/** How a writer waits: the defaults, or shorter in a test. */
export interface LockTiming {
  readonly waitMs: number
}

const DEFAULT_TIMING: LockTiming = { waitMs: WAIT_MS }

/** The lock of the project whose root configuration is `configPath`. */
export const writeLockPathOf = (configPath: string): string =>
  join(dirname(resolve(configPath)), WRITE_LOCK_NAME)

const isCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code

/** Create `path` exclusively with `content`; `false` when it already exists. */
const createExclusive = async (path: string, content: string): Promise<boolean> => {
  const handle = await open(path, 'wx', 0o600).catch((error: unknown) => {
    if (isCode(error, 'EEXIST')) return undefined
    throw error
  })
  if (handle === undefined) return false
  try {
    await handle.writeFile(content, 'utf-8')
  } finally {
    await handle.close()
  }
  return true
}

const readText = async (path: string): Promise<string | undefined> =>
  readFile(path, 'utf-8').catch(() => undefined)

const parseHolder = (text: string | undefined): Holder | undefined => {
  const match = /^(\d+) (\S+) (\S+)$/.exec((text ?? '').trim())
  return match === null
    ? undefined
    : { pid: Number(match[1]), host: match[2] ?? '', token: match[3] ?? '' }
}

const renderHolder = (holder: Holder): string =>
  `${String(holder.pid)} ${holder.host} ${holder.token}\n`

/** Whether `pid` names a live process on this machine. */
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it exists, under another account.
    return isCode(error, 'EPERM')
  }
}

const ageOf = async (path: string): Promise<number | undefined> =>
  stat(path).then(
    (info) => Date.now() - info.mtimeMs,
    () => undefined
  )

/** Whether the lock read as `text` was left by a holder that will never release it. */
const isAbandoned = async (path: string, text: string | undefined): Promise<boolean> => {
  const age = await ageOf(path)
  if (age === undefined) return false
  if (age > STALE_AFTER_MS) return true
  const holder = parseHolder(text)
  // A lock being written this instant reads empty: its holder is alive.
  if (holder === undefined) return false
  return holder.host === hostname() && !isAlive(holder.pid)
}

/**
 * Remove the lock read as `seen`, if it still holds exactly that: the break is
 * serialised by `<lock>.break`, so the re-read and the removal are one step.
 */
const breakAbandoned = async (path: string, seen: string | undefined): Promise<void> => {
  const breaker = `${path}.break`
  if (!(await createExclusive(breaker, renderHolder(holderOfThisProcess())))) {
    const age = await ageOf(breaker)
    if (age !== undefined && age > BREAK_STALE_AFTER_MS) await unlink(breaker).catch(() => {})
    return
  }
  try {
    if ((await readText(path)) === seen) await unlink(path).catch(() => {})
  } finally {
    await unlink(breaker).catch(() => {})
  }
}

const holderOfThisProcess = (): Holder => ({
  pid: process.pid,
  host: hostname(),
  token: randomUUID(),
})

/** A short, jittered pause, so waiters started together do not retry in step. */
const pause = async (): Promise<void> => Bun.sleep(15 + Math.floor(Math.random() * 35))

/** Take the lock, breaking an abandoned one, until `deadline`. */
const takeBy = async (path: string, holder: Holder, deadline: number): Promise<Held | number> => {
  if (await createExclusive(path, renderHolder(holder))) return { path, token: holder.token }
  const seen = await readText(path)
  if (await isAbandoned(path, seen)) {
    await breakAbandoned(path, seen)
    return takeBy(path, holder, deadline)
  }
  if (Date.now() >= deadline) return parseHolder(seen)?.pid ?? 0
  await pause()
  return takeBy(path, holder, deadline)
}

const acquire = (
  configPath: string,
  timing: LockTiming
): Effect.Effect<Held, ConfigWriteBusy | ConfigWriteLockFailed> =>
  Effect.tryPromise({
    try: async () =>
      takeBy(writeLockPathOf(configPath), holderOfThisProcess(), Date.now() + timing.waitMs),
    catch: (cause) => new ConfigWriteLockFailed({ cause }),
  }).pipe(
    Effect.filterOrFail(
      (taken): taken is Held => typeof taken !== 'number',
      (taken) => new ConfigWriteBusy({ holder: taken === 0 ? undefined : Number(taken) })
    )
  )

/**
 * Remove the lock if it is still this holder's. A lock already gone, or broken
 * as abandoned, has nothing left to release.
 *
 * @total every step catches its own failure
 */
const removeIfHeld = async (held: Held): Promise<void> => {
  if (parseHolder(await readText(held.path))?.token === held.token)
    await unlink(held.path).catch(() => {})
}

const release = (held: Held): Effect.Effect<void> => Effect.promise(async () => removeIfHeld(held))

/** What a write run under the lock ended with. */
export type Locked<A> =
  { readonly _tag: 'Ran'; readonly value: A } | ConfigWriteBusy | ConfigWriteLockFailed

/** `use` threw: carried out of the Effect so the caller rethrows it as it was. */
class UseThrew extends Data.TaggedError('UseThrew')<{ readonly cause: unknown }> {}

/**
 * Run `use` holding the write lock of the project whose root configuration is
 * `configPath`, released however `use` ends. Answers what `use` returned, or
 * why the lock was not taken; an exception `use` threw is rethrown.
 */
export const withConfigWriteLock = async <A>(
  configPath: string,
  use: () => Promise<A>,
  timing: LockTiming = DEFAULT_TIMING
): Promise<Locked<A>> => {
  const program = Effect.acquireUseRelease(
    acquire(configPath, timing),
    () =>
      Effect.tryPromise({
        try: use,
        catch: (cause) => new UseThrew({ cause }),
      }),
    release
  ).pipe(
    Effect.map((value): Locked<A> => ({ _tag: 'Ran', value })),
    Effect.catchTags({
      ConfigWriteBusy: (busy) => Effect.succeed<Locked<A>>(busy),
      ConfigWriteLockFailed: (failed) => Effect.succeed<Locked<A>>(failed),
    })
  )
  const outcome = await Effect.runPromise(Effect.result(program))
  if (outcome._tag === 'Failure') throw outcome.failure.cause
  return outcome.success
}

/** The refusal a writer answers when the lock was not taken. */
export const lockRefusalMessage = (outcome: ConfigWriteBusy | ConfigWriteLockFailed): string =>
  outcome._tag === 'ConfigWriteBusy'
    ? `Refused: another change to this project is being written right now${
        outcome.holder === undefined ? '' : ` (process ${String(outcome.holder)})`
      } and did not finish within ${String(WAIT_MS / 1000)} seconds. Nothing was written: read the file again and call again.`
    : `Refused: this project's write lock (${WRITE_LOCK_NAME}) could not be created: ${String(
        outcome.cause instanceof Error ? outcome.cause.message : outcome.cause
      )}. Nothing was written.`

/**
 * Run `use` under the lock, or answer `refuse` with the reason it was not taken.
 * It is one change: its readings of the app's database wait once for one that
 * does not answer.
 */
export const lockedOr = async <A>(
  configPath: string,
  use: () => Promise<A>,
  refuse: (message: string) => A
): Promise<A> => {
  const outcome = await withConfigWriteLock(configPath, async () => withinOneChange(use))
  return outcome._tag === 'Ran' ? outcome.value : refuse(lockRefusalMessage(outcome))
}
