/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One `bun run quality` at a time, machine-wide — held by the script itself.
 *
 * ─── WHY THE SCRIPT TAKES ITS OWN LOCK ─────────────────────────────────────
 *
 * Two quality runs at once on one machine do not merely run slowly: they fight
 * over CPU until deadlines trip, their Smart E2E halves race for the same fixed
 * helper ports, and each reports the other's damage as its own red gate. The rule is therefore "one quality run at a time, machine-wide".
 *
 * The script takes it: a wrapper each caller typed was forgotten. Maintainer-only:
 * {@link holdMachineLock} skips it in a clone declared `contributor` (`checkout-role.ts`).
 *
 * ─── WHERE IT LIVES ────────────────────────────────────────────────────────
 *
 * `<git-common-dir>/sovrium-quality.lock`. `git rev-parse --git-common-dir`
 * answers the SAME directory from the primary checkout and from every linked
 * worktree, so all of them contend for one lock — which is the point: the
 * resource being protected is the machine, and every worktree is on it.
 *
 * ─── HOW IT IS HELD ────────────────────────────────────────────────────────
 *
 * `mkdir` is the atomic test-and-set: exactly one caller gets it, everyone
 * else gets `EEXIST`. The winner then writes `holder.json` (pid, worktree,
 * start time) inside, so a loser can say WHO holds it and a later caller can
 * tell a live holder from a crashed one.
 *
 * A lock is STALE, and is broken, when:
 *   * its holder's pid is dead (`process.kill(pid, 0)` throws `ESRCH`), or
 *   * it has no readable holder file and is older than
 *     {@link HOLDERLESS_GRACE_MS} — the window between a winner's `mkdir` and
 *     its `writeFile` is microseconds, so an old holderless lock is a crash in
 *     that window, not a winner still writing.
 *
 * Breaking happens under a second mutex, the sibling directory
 * `sovrium-quality.lock.breaking` ({@link qualityLockBreakDir}), taken with the
 * same atomic `mkdir`. Its holder RE-READS the lock and breaks it only when it
 * is still stale with the SAME identity it judged (pid and start time, or still
 * holderless), then removes it and `mkdir`s again. Without that mutex one
 * interleaving would let two callers win: B judges a stale lock, A breaks it
 * and takes it, then B removes A's fresh lock and takes it too. Under the mutex
 * only one caller can remove the lock at a time, and a plain `mkdir` can never
 * remove anything, so the lock cannot change between the re-check and the
 * removal.
 *
 * A break mutex left by a caller that crashed mid-break (it lives for
 * microseconds) is removed once older than {@link HOLDERLESS_GRACE_MS}. Two
 * callers clearing the same abandoned mutex at once can still both proceed, so
 * the guarantee is "one winner, unless a breaker crashed inside the break AND
 * two others then race to clear its mutex".
 *
 * Release removes the lock ONLY when its holder file names this process: a
 * caller whose lock was (wrongly) broken must not then delete the NEXT holder's.
 *
 * Known limit: pid reuse. A holder that died without releasing, whose pid the
 * OS has since handed to an unrelated process, reads as alive. The refusal
 * message prints the holder so an operator can see it is not a quality run and
 * remove the directory by hand.
 *
 * All IO is injected ({@link QualityLockDeps}) so the decisions are unit-tested
 * without touching the real filesystem and without `mock.module`.
 *
 * ─── `--wait` IS A QUEUE, OLDEST WAITER FIRST ──────────────────────────────
 *
 * A bare poll loop is not fair: when the holder releases, whichever waiter
 * happens to poll next wins, so a run that queued a minute ago can take the lock
 * from one that has queued for half an hour, and do it again on the next release.
 * So a `--wait` caller takes a TICKET first: one file per waiter in
 * `<git-common-dir>/sovrium-quality.queue/`, named `<epoch-ms>-<pid>.ticket`, so
 * the names sort in arrival order. Only the waiter holding the OLDEST live ticket
 * tries the lock; the rest only wait. The head polls every
 * {@link QUALITY_LOCK_HEAD_POLL_MS}, the rest every {@link QUALITY_LOCK_POLL_MS}.
 *
 * The queue is a SIBLING of the lock directory, not inside it, because the lock
 * directory is the mutex itself: it is created and removed on every hand-over.
 *
 * A caller WITHOUT `--wait` refuses whenever a live ticket exists, even if the
 * lock itself is momentarily free: taking it would jump the queue.
 *
 * A ticket is STALE, and pruned by whoever sees it, when its pid is dead or
 * when it has not been refreshed for {@link QUALITY_LOCK_TICKET_STALE_MS}: every
 * waiter rewrites its own ticket on each poll, so the age test also covers a
 * killed waiter whose pid the OS has already reused. A waiter that finds its
 * own ticket gone (pruned while the machine slept) writes it back under the
 * SAME name, keeping its place.
 *
 * ─── ONE LOCK FOR EVERY HEAVY GATE, NOT ONE PER GATE ───────────────────────
 *
 * The E2E wrapper (`scripts/dev/e2e-run.ts`) takes this SAME lock for a domain
 * sweep (`bun test:e2e:domain <dir>`) and for the full regression run, through
 * {@link holdMachineLock}. One lock rather than a second `sovrium-e2e.lock`,
 * for two reasons:
 *
 *   * The resource is the machine, not the gate. A quality run and a domain
 *     sweep side by side load it exactly as two quality runs do, which is the
 *     load the rule exists to prevent; two locks would permit it.
 *   * Quality's own Smart E2E boots test servers on the fixed global helper
 *     ports (AI 4100, WEBHOOK 4200, MOCK 4300), and so does every sweep. Two
 *     locks would let the two race for those ports and each report the other's
 *     bind failure as a red spec.
 *
 * The cost is that a sweep queues behind a quality run and vice versa, which is
 * the point. `holder.json` carries an optional `command` naming WHICH gate holds
 * the lock. Nothing nests: `check-quality.ts` calls the Playwright CLI directly
 * for Smart E2E and never goes through the wrapper, so it never waits on itself.
 *
 * `bun run gates:lane` does NOT take this lock: it takes one of the counted slots
 * of `scripts/lib/lane-slots.ts`, built on the primitives here ({@link acquireInQueue},
 * {@link tryAcquireQualityLock}).
 */

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  printJournal,
  printJournalError,
  printJournalWarning,
} from '@/infrastructure/logging/cli-output'
import { readCheckoutRole, usesMachineLock } from './checkout-role'
import { withNoLazyFetch } from './git-env'

/** The lock directory's name inside the git common dir. */
export const QUALITY_LOCK_DIRNAME = 'sovrium-quality.lock'

/** The file inside the lock directory naming its holder. */
export const QUALITY_LOCK_HOLDER_FILE = 'holder.json'

/** How long a lock may exist without a holder file before it counts as a crash. */
export const HOLDERLESS_GRACE_MS = 60_000

/** How often a `--wait` caller behind another waiter re-reads the queue. */
export const QUALITY_LOCK_POLL_MS = 30_000

/** How often the OLDEST waiter tries the lock: the hand-over gap after a release. */
export const QUALITY_LOCK_HEAD_POLL_MS = 5000

/** The queue directory's name, beside the lock directory in the git common dir. */
export const QUALITY_QUEUE_DIRNAME = 'sovrium-quality.queue'

/** A ticket not refreshed for this long belongs to a waiter that is gone. */
export const QUALITY_LOCK_TICKET_STALE_MS = 4 * QUALITY_LOCK_POLL_MS

/** Who holds the lock, as its holder wrote it. */
export interface QualityLockHolder {
  readonly pid: number
  readonly worktree: string
  readonly startedAt: string
  /** Which gate holds it (`bun run quality`, `bun test:e2e:domain tables`). Absent from older holders. */
  readonly command?: string
}

/** The filesystem and process facts the lock decisions read. Injected for tests. */
export interface QualityLockDeps {
  /** Atomic create. MUST throw an error whose `code` is `'EEXIST'` when the path exists. */
  readonly mkdir: (path: string) => void
  readonly writeFile: (path: string, data: string) => void
  /** `undefined` when the file is missing or unreadable. */
  readonly readFile: (path: string) => string | undefined
  /** Recursive, and silent when the path is already gone. */
  readonly removeDir: (path: string) => void
  /** Create a directory and its parents; silent when it exists. */
  readonly ensureDir: (path: string) => void
  /** The entry names directly inside a directory; empty when it is missing. */
  readonly listDir: (path: string) => readonly string[]
  /** Silent when the file is already gone. */
  readonly removeFile: (path: string) => void
  /** Milliseconds since the path was last modified; `undefined` when it is gone. */
  readonly ageMs: (path: string) => number | undefined
  /** False only when the pid is known to be dead. */
  readonly isAlive: (pid: number) => boolean
  readonly pid: number
  readonly worktree: string
  readonly now: () => Date
  /** Written into the holder file so a refused caller can say which gate it waits on. */
  readonly command?: string
}

/** The outcome of one acquisition attempt. */
export type QualityLockAttempt =
  | {
      readonly kind: 'acquired'
      /** The stale holder this attempt broke on the way in, if any. */
      readonly brokeStale?: QualityLockHolder | 'holderless'
    }
  | {
      readonly kind: 'held'
      /** `undefined` when the lock exists but its holder file is not (yet) readable. */
      readonly holder: QualityLockHolder | undefined
      /** Live `--wait` tickets this caller would have jumped (absent when none). */
      readonly queued?: number
    }

const isEexist = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'EEXIST'

/** Parse a holder file; `undefined` for anything that is not a well-formed holder. */
export const parseQualityLockHolder = (raw: string | undefined): QualityLockHolder | undefined => {
  if (raw === undefined) return undefined
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return undefined
    const { pid, worktree, startedAt, command } = value as Record<string, unknown>
    if (
      typeof pid !== 'number' ||
      !Number.isInteger(pid) ||
      pid <= 0 ||
      typeof worktree !== 'string' ||
      typeof startedAt !== 'string'
    ) {
      return undefined
    }
    return typeof command === 'string' && command !== ''
      ? { pid, worktree, startedAt, command }
      : { pid, worktree, startedAt }
  } catch {
    return undefined
  }
}

const holderPath = (lockDir: string): string => join(lockDir, QUALITY_LOCK_HOLDER_FILE)

/** The holder a lock directory names, or `undefined` when it is free or not yet written. */
export const readHolder = (lockDir: string, deps: QualityLockDeps): QualityLockHolder | undefined =>
  parseQualityLockHolder(deps.readFile(holderPath(lockDir)))

/** `true` when the directory was created by this call, `false` on `EEXIST`. Rethrows anything else. */
const tryMkdir = (lockDir: string, deps: QualityLockDeps): boolean => {
  try {
    deps.mkdir(lockDir)
    return true
  } catch (error) {
    if (isEexist(error)) return false
    throw error
  }
}

const claim = (lockDir: string, deps: QualityLockDeps): void => {
  const holder: QualityLockHolder = {
    pid: deps.pid,
    worktree: deps.worktree,
    startedAt: deps.now().toISOString(),
    ...(deps.command === undefined ? {} : { command: deps.command }),
  }
  deps.writeFile(holderPath(lockDir), `${JSON.stringify(holder, undefined, 2)}\n`)
}

/**
 * Why an existing lock may be broken, or `undefined` when it is live.
 *
 * A holder file naming a live pid is live. A holder file naming a dead pid is
 * stale. No readable holder file is live while young (a winner between `mkdir`
 * and `writeFile`) and stale once older than {@link HOLDERLESS_GRACE_MS}.
 */
export const staleReason = (
  lockDir: string,
  deps: QualityLockDeps
): QualityLockHolder | 'holderless' | undefined => {
  const holder = readHolder(lockDir, deps)
  if (holder !== undefined) return deps.isAlive(holder.pid) ? undefined : holder
  const age = deps.ageMs(lockDir)
  return age !== undefined && age > HOLDERLESS_GRACE_MS ? 'holderless' : undefined
}

/**
 * One attempt: take the lock, or break it when stale and take it, or report
 * who holds it. Never waits.
 */
export const tryAcquireQualityLock = (
  lockDir: string,
  deps: QualityLockDeps
): QualityLockAttempt => {
  if (tryMkdir(lockDir, deps)) {
    claim(lockDir, deps)
    return { kind: 'acquired' }
  }
  const stale = staleReason(lockDir, deps)
  if (stale === undefined) return { kind: 'held', holder: readHolder(lockDir, deps) }
  const breakDir = qualityLockBreakDir(lockDir)
  // Another caller is breaking it right now: report it held and let the next poll see the outcome.
  if (!takeBreakMutex(breakDir, deps)) return { kind: 'held', holder: readHolder(lockDir, deps) }
  try {
    return breakStaleLock(lockDir, stale, deps)
  } finally {
    deps.removeDir(breakDir)
  }
}

/** The break mutex beside a lock directory: only its holder may remove the lock. */
export const qualityLockBreakDir = (lockDir: string): string => `${lockDir}.breaking`

/** Whether two stale judgements name the same lock incarnation. */
const sameStale = (
  a: QualityLockHolder | 'holderless',
  b: QualityLockHolder | 'holderless'
): boolean =>
  a === 'holderless' || b === 'holderless'
    ? a === b
    : a.pid === b.pid && a.startedAt === b.startedAt

/** Take the break mutex, clearing one abandoned by a breaker that crashed mid-break. */
const takeBreakMutex = (breakDir: string, deps: QualityLockDeps): boolean => {
  if (tryMkdir(breakDir, deps)) return true
  const age = deps.ageMs(breakDir)
  if (age === undefined || age <= HOLDERLESS_GRACE_MS) return false
  deps.removeDir(breakDir)
  return tryMkdir(breakDir, deps)
}

/**
 * Under the break mutex: re-read the lock, and remove it only when it is still
 * the stale incarnation judged before the mutex was taken. Nothing else removes
 * the lock while the mutex is held, so it cannot change between this re-check
 * and the removal.
 */
const breakStaleLock = (
  lockDir: string,
  judged: QualityLockHolder | 'holderless',
  deps: QualityLockDeps
): QualityLockAttempt => {
  if (deps.ageMs(lockDir) === undefined && tryMkdir(lockDir, deps)) {
    // Released between the judgement and the mutex: an ordinary free lock.
    claim(lockDir, deps)
    return { kind: 'acquired' }
  }
  const again = staleReason(lockDir, deps)
  if (again === undefined || !sameStale(judged, again)) {
    return { kind: 'held', holder: readHolder(lockDir, deps) }
  }
  deps.removeDir(lockDir)
  // A plain caller may still win this mkdir between the removal and ours: one winner either way.
  if (tryMkdir(lockDir, deps)) {
    claim(lockDir, deps)
    return { kind: 'acquired', brokeStale: judged }
  }
  return { kind: 'held', holder: readHolder(lockDir, deps) }
}

/**
 * Remove the lock if, and only if, this process holds it. Idempotent: safe to
 * call from `finally`, a signal handler AND the `exit` hook.
 */
export const releaseQualityLock = (lockDir: string, deps: QualityLockDeps): boolean => {
  const holder = readHolder(lockDir, deps)
  if (holder === undefined || holder.pid !== deps.pid) return false
  deps.removeDir(lockDir)
  return true
}

/** The queue directory that goes with a lock directory. */
export const qualityQueueDir = (lockDir: string): string =>
  join(dirname(lockDir), QUALITY_QUEUE_DIRNAME)

/** One waiter's place in the queue. `name` sorts in arrival order. */
export interface QualityLockTicket {
  readonly name: string
  readonly pid: number
}

const TICKET_PATTERN = /^(\d{15})-(\d{10})\.ticket$/

/** The ticket a waiter takes at `now`: zero-padded so names sort in arrival order. */
export const makeQualityLockTicket = (now: Date, pid: number): QualityLockTicket => ({
  name: `${String(now.getTime()).padStart(15, '0')}-${String(pid).padStart(10, '0')}.ticket`,
  pid,
})

/** Parse a queue entry name; `undefined` for anything that is not a ticket. */
export const parseQualityLockTicket = (name: string): QualityLockTicket | undefined => {
  const match = TICKET_PATTERN.exec(name)
  return match?.[2] === undefined ? undefined : { name, pid: Number(match[2]) }
}

const writeTicket = (queueDir: string, ticket: QualityLockTicket, deps: QualityLockDeps): void => {
  deps.ensureDir(queueDir)
  deps.writeFile(
    join(queueDir, ticket.name),
    `${JSON.stringify({ pid: ticket.pid, worktree: deps.worktree, command: deps.command })}\n`
  )
}

/**
 * The live tickets, oldest first. Prunes, as it reads, every ticket whose pid
 * is dead or which has not been refreshed for {@link QUALITY_LOCK_TICKET_STALE_MS}
 * — except this process's own, which only it may remove.
 */
export const liveQualityLockTickets = (
  queueDir: string,
  deps: QualityLockDeps
): readonly QualityLockTicket[] =>
  [...deps.listDir(queueDir)]
    .sort()
    .map(parseQualityLockTicket)
    .filter((ticket): ticket is QualityLockTicket => ticket !== undefined)
    .filter((ticket) => {
      if (ticket.pid === deps.pid) return true
      const age = deps.ageMs(join(queueDir, ticket.name))
      const stale =
        !deps.isAlive(ticket.pid) || (age !== undefined && age > QUALITY_LOCK_TICKET_STALE_MS)
      if (stale) deps.removeFile(join(queueDir, ticket.name))
      return !stale
    })

/** How {@link acquireQualityLock} waits. */
export interface QualityLockWaitOptions {
  /** Queue until acquired (`--wait`) instead of returning the first `held`. */
  readonly wait: boolean
  /** The poll of a waiter with others ahead of it. */
  readonly pollMs?: number
  /** The poll of the oldest waiter; never longer than `pollMs`. */
  readonly headPollMs?: number
  readonly sleep: (ms: number) => Promise<void>
  /**
   * Called once per poll while waiting, with how many live tickets are ahead
   * of this one (0: next in line, waiting for the holder) and the next sleep.
   */
  readonly onWaiting?: (
    holder: QualityLockHolder | undefined,
    ahead: number,
    retryMs: number
  ) => void
  /** Hands the caller a remover for this waiter's ticket, for an `exit` hook. */
  readonly onTicket?: (removeTicket: () => void) => void
}

/** One waiter in a ticket queue: what it tries when its turn comes, and how it waits. */
export interface QueueTurn<T> extends Omit<QualityLockWaitOptions, 'wait' | 'onWaiting'> {
  /** Tried by the OLDEST live ticket only; `undefined` keeps it waiting. */
  readonly attempt: () => T | undefined
  /** Called once per poll while waiting: live tickets ahead of this one, and the next sleep. */
  readonly onWaiting?: (ahead: number, retryMs: number) => void
}

const waitInQueue = async <T>(
  queueDir: string,
  ticket: QualityLockTicket,
  deps: QualityLockDeps,
  turn: QueueTurn<T>
): Promise<T> => {
  const tickets = liveQualityLockTickets(queueDir, deps)
  // Refresh (or, if it was pruned while this machine slept, restore) our own
  // ticket under its ORIGINAL name, so it keeps both its age and its place.
  writeTicket(queueDir, ticket, deps)
  const ahead = tickets.filter((other) => other.name < ticket.name).length
  const pollMs = turn.pollMs ?? QUALITY_LOCK_POLL_MS
  const retryMs =
    ahead === 0 ? Math.min(turn.headPollMs ?? QUALITY_LOCK_HEAD_POLL_MS, pollMs) : pollMs
  const won = ahead === 0 ? turn.attempt() : undefined
  if (won !== undefined) {
    deps.removeFile(join(queueDir, ticket.name))
    return won
  }
  turn.onWaiting?.(ahead, retryMs)
  await turn.sleep(retryMs)
  return waitInQueue(queueDir, ticket, deps, turn)
}

/** Take a ticket in `queueDir` and resolve once this waiter is the oldest AND its attempt succeeds. */
export const acquireInQueue = async <T>(
  queueDir: string,
  deps: QualityLockDeps,
  turn: QueueTurn<T>
): Promise<T> => {
  const ticket = makeQualityLockTicket(deps.now(), deps.pid)
  writeTicket(queueDir, ticket, deps)
  turn.onTicket?.(() => deps.removeFile(join(queueDir, ticket.name)))
  return waitInQueue(queueDir, ticket, deps, turn)
}

/**
 * Acquire. Without `wait`, one attempt: `held` when the lock is held OR when
 * live waiters are queued (taking a free lock would jump them). With `wait`,
 * take a ticket and resolve only once this waiter is the oldest and holds the
 * lock.
 */
export const acquireQualityLock = async (
  lockDir: string,
  deps: QualityLockDeps,
  options: QualityLockWaitOptions
): Promise<QualityLockAttempt> => {
  const queueDir = qualityQueueDir(lockDir)
  const { wait, onWaiting, ...waiting } = options
  if (!wait) {
    const queued = liveQualityLockTickets(queueDir, deps).length
    return queued > 0
      ? { kind: 'held', holder: readHolder(lockDir, deps), queued }
      : tryAcquireQualityLock(lockDir, deps)
  }
  return acquireInQueue<QualityLockAttempt>(queueDir, deps, {
    ...waiting,
    attempt: () => {
      const attempt = tryAcquireQualityLock(lockDir, deps)
      return attempt.kind === 'acquired' ? attempt : undefined
    },
    onWaiting: (ahead, retryMs) => onWaiting?.(readHolder(lockDir, deps), ahead, retryMs),
  })
}

/** One sentence naming the holder, for the refusal and the wait journal. */
export const describeQualityLockHolder = (holder: QualityLockHolder | undefined): string =>
  holder === undefined
    ? 'a run that has not yet written its holder file'
    : `pid ${holder.pid} in ${holder.worktree}, started ${holder.startedAt}` +
      (holder.command === undefined ? '' : ` (${holder.command})`)

/**
 * The lock directory for a `git rev-parse --git-common-dir` answer, which git
 * prints RELATIVE to the cwd from the primary checkout (`.git`) and absolute
 * from a linked worktree. `undefined` when git gave no answer.
 */
export const resolveQualityLockDir = (
  gitCommonDir: string | undefined,
  cwd: string
): string | undefined => {
  const dir = gitCommonDir?.trim()
  if (dir === undefined || dir === '') return undefined
  return join(isAbsolute(dir) ? dir : resolve(cwd, dir), QUALITY_LOCK_DIRNAME)
}

const isAliveLive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the pid exists but belongs to another user — alive.
    return (error as { code?: unknown }).code !== 'ESRCH'
  }
}

/** The real filesystem and process, for `check-quality.ts`. */
export const liveQualityLockDeps = (worktree: string, command?: string): QualityLockDeps => ({
  mkdir: (path) => mkdirSync(path),
  writeFile: (path, data) => writeFileSync(path, data),
  readFile: (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return undefined
    }
  },
  removeDir: (path) => rmSync(path, { recursive: true, force: true }),
  ensureDir: (path) => void mkdirSync(path, { recursive: true }),
  listDir: (path) => {
    try {
      return readdirSync(path)
    } catch {
      return []
    }
  },
  removeFile: (path) => rmSync(path, { force: true }),
  ageMs: (path) => {
    try {
      return Date.now() - statSync(path).mtimeMs
    } catch {
      return undefined
    }
  },
  isAlive: isAliveLive,
  pid: process.pid,
  worktree,
  now: () => new Date(),
  ...(command === undefined ? {} : { command }),
})

/** `git rev-parse --git-common-dir` from `cwd`, or `undefined` when git cannot answer. */
export const readGitCommonDir = (cwd: string): string | undefined => {
  try {
    const result = Bun.spawnSync(['git', 'rev-parse', '--git-common-dir'], {
      cwd,
      env: withNoLazyFetch(process.env),
    })
    return result.exitCode === 0 ? result.stdout.toString().trim() : undefined
  } catch {
    return undefined
  }
}

/**
 * Every descendant of `rootPid`, children before grandchildren.
 *
 * WHY: a `kill -INT <pid>` aimed at the quality run reaches the run alone, not
 * its process group, so its ESLint, `tsc` or Playwright children survive as
 * orphans. Releasing the lock at that moment would let the next run start
 * while the previous one's orphans still hold the CPU and the E2E ports —
 * precisely what the lock exists to prevent. The signal handler therefore
 * forwards the signal to these pids first, BY PID and never by pattern: only
 * processes this run spawned are touched.
 *
 * `listChildren` is injected (`pgrep -P` in production) so the walk is tested
 * without spawning; a pid seen twice is not revisited.
 */
export const descendantPids = (
  rootPid: number,
  listChildren: (pid: number) => readonly number[]
): readonly number[] => {
  const walk = (frontier: readonly number[], seen: ReadonlySet<number>): readonly number[] => {
    const next = frontier
      .flatMap((pid) => listChildren(pid))
      .filter((pid, index, all) => !seen.has(pid) && all.indexOf(pid) === index)
    return next.length === 0 ? [] : [...next, ...walk(next, new Set([...seen, ...next]))]
  }
  return walk([rootPid], new Set([rootPid]))
}

/** `pgrep -P <pid>`: the direct children of a pid, or none when it cannot answer. */
export const listChildPids = (pid: number): readonly number[] => {
  try {
    const result = Bun.spawnSync(['pgrep', '-P', String(pid)])
    return result.stdout
      .toString()
      .split('\n')
      .map((line) => Number.parseInt(line.trim(), 10))
      .filter((child) => Number.isInteger(child) && child > 0)
  } catch {
    return []
  }
}

/** Forward `signal` to every descendant of this process, by pid. Best effort. */
export const signalDescendants = (signal: NodeJS.Signals): void => {
  for (const pid of descendantPids(process.pid, listChildPids)) {
    try {
      process.kill(pid, signal)
    } catch {
      // Already gone between the walk and the signal.
    }
  }
}

/** Run `release` on every exit, and turn SIGINT/SIGTERM into one after stopping this run's children. */
export const releaseOnExit = (release: () => void): void => {
  process.on('exit', release)
  process.on('SIGINT', () => {
    signalDescendants('SIGINT')
    process.exit(130)
  })
  process.on('SIGTERM', () => {
    signalDescendants('SIGTERM')
    process.exit(143)
  })
}

/** What one caller of {@link holdMachineLock} says about itself. */
export interface MachineLockLabels {
  /** The journal tag every line is printed under. */
  readonly tag: string
  /** Written into `holder.json`, read back by a refused or waiting caller. */
  readonly command: string
  /** The opening of the refusal sentence, up to the colon. */
  readonly heldBy: string
  /** What the waiting line says it waits for. */
  readonly waitingFor: string
  /** What the stale-lock warning calls the lock it broke. */
  readonly staleLabel: string
  /** What the holder should be, for the remove-by-hand hint. */
  readonly runNoun: string
}

/** The labels `check-quality.ts` has always printed. Pinned by a test. */
export const QUALITY_LOCK_LABELS: MachineLockLabels = {
  tag: 'quality',
  command: 'bun run quality',
  heldBy: 'Another quality run holds the machine-wide lock',
  waitingFor: 'the quality lock',
  staleLabel: 'quality lock',
  runNoun: 'a quality run',
}

/** The refusal printed when the lock is held, or waiters are queued, and `--wait` was not given. */
export const machineLockRefusal = (
  labels: MachineLockLabels,
  holder: QualityLockHolder | undefined,
  lockDir: string,
  queued = 0
): string =>
  queued > 0 && holder === undefined
    ? `The machine-wide lock is free but ${queued} --wait run${queued === 1 ? ' is' : 's are'} ` +
      'queued for it, and taking it now would jump them. Nothing was run. Re-run with --wait ' +
      `to queue behind them; a dead waiter's ticket in ${qualityQueueDir(lockDir)} is pruned on the next poll.`
    : `${labels.heldBy}: ${describeQualityLockHolder(holder)}` +
      (queued > 0 ? `, with ${queued} more queued` : '') +
      '. Nothing was run. Re-run with --wait to queue behind it; if that process is not ' +
      `${labels.runNoun}, remove ${lockDir} by hand.`

/** The line printed while `--wait` queues: who holds it, this waiter's place, the next retry. */
export const machineLockWaiting = (
  labels: MachineLockLabels,
  holder: QualityLockHolder | undefined,
  ahead = 0,
  retryMs = QUALITY_LOCK_POLL_MS
): string =>
  `Waiting for ${labels.waitingFor}, held by ${describeQualityLockHolder(holder)} — ` +
  (ahead === 0 ? 'next in line' : `${ahead} waiter${ahead === 1 ? '' : 's'} ahead`) +
  `, retrying in ${retryMs / 1000} s.`

/** The warning printed after breaking a stale lock on the way in. */
export const machineLockBrokeStale = (
  labels: MachineLockLabels,
  stale: QualityLockHolder | 'holderless'
): string =>
  `Broke a stale ${labels.staleLabel} left by ${
    stale === 'holderless'
      ? 'a run that crashed before naming itself'
      : `dead ${describeQualityLockHolder(stale)}`
  }.`

/**
 * Take the machine-wide heavy-gate lock, or exit.
 *
 * Refuses (exit 1, naming the holder) when another run holds it, unless
 * `wait`, which polls every {@link QUALITY_LOCK_POLL_MS}. Breaks a stale lock
 * with a warning. Fails OPEN with a warning when git cannot name the common
 * dir: a checkout git cannot describe has no shared lock to take, and refusing
 * to run there would be worse than running it unguarded.
 *
 * Returns the idempotent release. It is also hooked on `exit` — which runs
 * synchronously on every `process.exit`, so success, failure and crash paths
 * all release — and SIGINT/SIGTERM become such an exit (128+n) after the
 * signal is forwarded to this run's own children, which a signal aimed at this
 * pid alone would otherwise leave running past the lock's release.
 */
export const holdMachineLock = async (options: {
  readonly wait: boolean
  readonly cwd: string
  readonly labels: MachineLockLabels
}): Promise<() => void> => {
  const { labels } = options
  if (!usesMachineLock(readCheckoutRole(options.cwd))) {
    printJournal(labels.tag, 'No machine lock: it is maintainer-only, and this is a contributor.')
    return () => undefined
  }
  const lockDir = resolveQualityLockDir(readGitCommonDir(options.cwd), options.cwd)
  if (lockDir === undefined) {
    printJournalWarning(
      labels.tag,
      'git could not name the common directory, so this run holds no machine-wide lock.'
    )
    return () => undefined
  }
  const deps = liveQualityLockDeps(options.cwd, labels.command)
  // The head waiter polls every 5 s: print a line when the holder or this
  // waiter's place changes, and otherwise at most once per normal poll.
  const printed = { key: '', at: 0 }
  const attempt = await acquireQualityLock(lockDir, deps, {
    wait: options.wait,
    sleep: (ms) => Bun.sleep(ms),
    onTicket: (removeTicket) => void process.on('exit', removeTicket),
    onWaiting: (holder, ahead, retryMs) => {
      const key = `${holder?.pid ?? '-'}:${ahead}`
      if (key === printed.key && Date.now() - printed.at < QUALITY_LOCK_POLL_MS) return
      printed.key = key
      printed.at = Date.now()
      printJournal(labels.tag, machineLockWaiting(labels, holder, ahead, retryMs))
    },
  })
  if (attempt.kind === 'held') {
    printJournalError(
      labels.tag,
      machineLockRefusal(labels, attempt.holder, lockDir, attempt.queued)
    )
    process.exit(1)
  }
  if (attempt.brokeStale !== undefined) {
    printJournalWarning(labels.tag, machineLockBrokeStale(labels, attempt.brokeStale))
  }
  const release = (): void => void releaseQualityLock(lockDir, deps)
  releaseOnExit(release)
  return release
}

/** Take the machine-wide lock for `check-quality.ts`, or exit. See {@link holdMachineLock}. */
export const holdQualityLock = (options: {
  readonly wait: boolean
  readonly cwd: string
}): Promise<() => void> => holdMachineLock({ ...options, labels: QUALITY_LOCK_LABELS })
