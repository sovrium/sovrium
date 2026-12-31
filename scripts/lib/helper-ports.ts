/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The E2E helper-port block a checkout writes in its gitignored `.env.local`:
 * which keys, how a free block is chosen, how two runs never claim the same one.
 * Shared by `bun run worktree new` and `bun run setup`.
 *
 * Imports nothing outside `node:`: `setup` loads it on a fresh clone, before
 * `node_modules` exists.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The three E2E helper ports a worktree overrides (global defaults 4100, 4200, 4300). */
export const HELPER_PORT_KEYS = ['AI_TEST_PORT', 'WEBHOOK_TEST_PORT', 'MOCK_SERVER_PORT'] as const

/** Every `*PORT*=<number>` an `.env.local` sets. */
export const portsIn = (envText: string): readonly number[] =>
  [...envText.matchAll(/^\s*(?:export\s+)?[A-Z0-9_]*PORT[A-Z0-9_]*\s*=\s*"?(\d{2,5})"?\s*$/gm)].map(
    (match) => Number(match[1])
  )

/** Offsets below this are the first range, which reads as the global defaults it stands beside. */
const FIRST_RANGE_END = 100
/** One past the last offset: 990 blocks in all, far past the worktrees one machine can hold. */
const LAST_OFFSET = 1000

/**
 * The three ports of block `offset`: 41nn/42nn/43nn for 10..99, then 21nnn/22nnn/23nnn for
 * 100..999. The first range holds 90 blocks and cannot be extended in place: 4100 + 100 is
 * the 4200 of another key. The second sits under the ephemeral ports macOS (49152) and Linux
 * (32768) hand out.
 */
export const helperBlock = (offset: number): readonly number[] =>
  (offset < FIRST_RANGE_END ? [4100, 4200, 4300] : [21_000, 22_000, 23_000]).map(
    (base) => base + offset
  )

/** The offset {@link helperBlock} made a block from: what names its reservation file. */
export const offsetOfBlock = (ports: readonly number[]): number => {
  const [first = 0] = ports
  return first < 21_000 ? first - 4100 : first - 21_000
}

/**
 * The first block no other worktree uses any port of. Offset 0 is the global default every
 * un-configured checkout shares, so it is never handed out, nor are 1..9 beside it. `used` is
 * read off the worktrees that exist, so a removed one frees its block by being gone.
 */
export const allocateHelperPorts = (
  used: ReadonlySet<number>,
  reserve: (offset: number) => boolean = () => true
): readonly number[] | undefined => {
  for (let offset = 10; offset < LAST_OFFSET; offset += 1) {
    const ports = helperBlock(offset)
    if (ports.every((port) => !used.has(port)) && reserve(offset)) return ports
  }
  return undefined
}

/** A reservation older than this is a crashed `new`'s leftover, and is taken over. */
export const RESERVATION_STALE_MS = 10 * 60_000

/**
 * Claim helper-port block `offset` for one `new`, atomically, in `dir` (the
 * git common dir's `sovrium-helper-ports/`, shared by every worktree). Two
 * `new` runs started together both read the peers' `.env.local` before either
 * writes its own, so the `.env.local` census alone hands both the same block:
 * the exclusive create (`wx`) is what makes the second run move on. The claim
 * is released once the new worktree's `.env.local` holds the block.
 */
export const reserveOffsetIn =
  (dir: string, now: () => number = Date.now) =>
  (offset: number): boolean => {
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${offset}.reserved`)
    try {
      writeFileSync(file, `${process.pid}\n`, { flag: 'wx' })
      return true
    } catch {
      // EEXIST: another `new` holds it, unless that run died before releasing it.
      const claimedAt = statSync(file, { throwIfNoEntry: false })?.mtimeMs
      if (claimedAt !== undefined && now() - claimedAt <= RESERVATION_STALE_MS) return false
      writeFileSync(file, `${process.pid}\n`)
      return true
    }
  }

/** A free block, and what gives its reservation back once an `.env.local` holds it. */
export interface PortClaim {
  readonly ports: readonly number[]
  readonly release: () => void
}

/**
 * Claim a block no worktree's `.env.local` uses, or `undefined` when
 * they hold every block. `primary` is the checkout whose `.git` is the common dir. A dry
 * run reserves nothing: it reports the block the census alone would give.
 */
export const claimHelperPorts = (
  worktrees: readonly string[],
  primary: string,
  dryRun = false
): PortClaim | undefined => {
  const used = new Set(
    worktrees.flatMap((root) => {
      const env = join(root, '.env.local')
      return existsSync(env) ? portsIn(readFileSync(env, 'utf8')) : []
    })
  )
  const reservations = join(primary, '.git', 'sovrium-helper-ports')
  const ports = allocateHelperPorts(used, dryRun ? undefined : reserveOffsetIn(reservations))
  if (ports === undefined) return undefined
  return {
    ports,
    release: () => rmSync(join(reservations, `${offsetOfBlock(ports)}.reserved`), { force: true }),
  }
}

export const envLocalText = (ports: readonly number[]): string =>
  [
    '# Written by `bun run worktree new` or `bun run setup`: E2E helper ports no other worktree uses,',
    '# so this worktree never collides with a peer on the global 4100/4200/4300. Gitignored.',
    ...HELPER_PORT_KEYS.map((key, index) => `${key}=${ports[index]}`),
    '',
  ].join('\n')

/**
 * What `.env.local` becomes once every helper port is set, or `undefined` when
 * it already sets them all. Only missing keys are appended: a line the person
 * wrote is never changed, moved or repeated.
 */
export const completeEnvLocal = (
  existing: string | undefined,
  ports: readonly number[]
): string | undefined => {
  if (existing === undefined || existing.trim() === '') return envLocalText(ports)
  const missing = missingPortKeys(existing)
  if (missing.length === 0) return undefined
  const added = missing.map((key) => `${key}=${ports[HELPER_PORT_KEYS.indexOf(key)]}`)
  return [
    existing.endsWith('\n') ? existing : `${existing}\n`,
    '# Added by `bun run setup`: E2E helper ports no other worktree uses.\n',
    ...added.map((line) => `${line}\n`),
  ].join('')
}

/** The helper-port keys an `.env.local` does not set. */
export const missingPortKeys = (envText: string): readonly (typeof HELPER_PORT_KEYS)[number][] =>
  HELPER_PORT_KEYS.filter(
    (key) => !new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`, 'm').test(envText)
  )
