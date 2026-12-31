#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Next Ids — the next free decision id and spec ids, across EVERY local branch
 * and worktree, not just the one you are on.
 *
 * ## Why
 *
 * Parallel branches that each allocate "the next free id" off their own base
 * hand out the same `DEC-NNNN` heading in `docs/user-stories/decisions.md`, or
 * the same spec id in `specs/`. Git merges some collisions silently, and the
 * drift and progress gates see them only after the merge. This script is the
 * allocation step: it reads what every in-flight branch and worktree has
 * already taken and prints numbers nobody holds.
 *
 * ## What it reads
 *
 *   - the base branch (`main`, or `--base <ref>`): every `DEC-<n>` heading of
 *     the ledger and every spec id under `specs/`;
 *   - every local branch NOT merged into the base: the lines it ADDED since its
 *     merge base (`git diff --unified=0 <base>...<branch>`), since what it
 *     shares with the base is already counted;
 *   - every worktree (`git worktree list`): its working tree against its merge
 *     base with the base branch, uncommitted changes included, plus its
 *     untracked files under the two trees.
 *
 * A DEC id counts where a ledger heading OPENS with it, and wherever `docs/`
 * (outside the ledger) or a unit test (`*.test.ts`, `*.test.tsx`) names it: a
 * story, an ADR or a test citing a decision the ledger does not hold yet means
 * someone has taken that number. Citations in the ledger's own bodies do not
 * count. A spec id is `<FAMILY>-<NNN>` (three digits) under `specs/`, in
 * `docs/` (a story lists the ids of its criteria before the RED spec exists) or
 * in a unit test; the next free id of a family is its highest number anywhere,
 * plus one. The fixtures of this script's own test ({@link FIXTURE_FILES}) are
 * not read.
 *
 * ## Output
 *
 * The next DEC id, the next ADR number (the highest `NNN-` file of
 * `docs/architecture/decisions/` anywhere, plus one), then the next spec id of
 * every family an unmerged branch
 * or worktree has GROWN past the base (those are the contested ones) and of
 * each family named on the command line:
 *
 *   bun run scripts/dev/next-ids.ts                         # DEC + ADR + contested families
 *   bun run scripts/dev/next-ids.ts APP-TABLES-FIELD        # also this family
 *   bun run scripts/dev/next-ids.ts --from specs/x.spec.ts  # also every family in that file
 *
 * ## Reservations
 *
 * Reading what is written is not enough: two lanes that ask before either has
 * written anything read the same tree and get the same number. So every printed
 * DEC id, ADR number and NAMED spec family's next id is also RESERVED for the
 * asking worktree in `<git-common-dir>/sovrium-id-reservations.json`, a file
 * every worktree of the clone shares, read and written under a `mkdir` lock
 * beside it. The next number is past the written ones AND past every live
 * reservation. Asking again from the same worktree prints the same reserved
 * number until it is written, so a re-check burns nothing. A reservation ends
 * when its id is written anywhere this script reads (the tally protects it from
 * then on), when its worktree no longer exists, or {@link RESERVATION_TTL_MS}
 * after it was last asked for. An id reserved and never written leaves a gap,
 * which no gate forbids. A run from a checkout that predates this file neither
 * reads nor writes reservations, so it still sees only what is written.
 *
 * Not covered: remote branches nobody has fetched, and work that exists only
 * in another clone. The uniqueness gates (`Decision Id Drift`, `Spec Id
 * Uniqueness`) remain the backstop at merge time.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, git } from '../lib/effect/command-service'

export const DECISIONS_PATH = 'docs/user-stories/decisions.md'
export const SPECS_DIR = 'specs'
export const ADR_DIR = 'docs/architecture/decisions'
export const DOCS_DIR = 'docs'

/** Test files whose ids are fixtures, never allocations: this script's own test. */
export const FIXTURE_FILES: readonly string[] = ['scripts/dev/next-ids.test.ts']

/** Unit tests, wherever they live, outside the vendored trees and the fixtures. */
const UNIT_TEST_PATHSPECS = [
  '*.test.ts',
  '*.test.tsx',
  ':(exclude)vendor',
  ...FIXTURE_FILES.map((file) => `:(exclude)${file}`),
] as const

const UNIT_TEST = /\.test\.tsx?$/

/** A unit test this script reads. Pure. */
export const isUnitTest = (file: string): boolean =>
  UNIT_TEST.test(file) && !file.startsWith('vendor/') && !FIXTURE_FILES.includes(file)

/** A file whose DEC citations allocate: `docs/` outside the ledger, or a unit test. Pure. */
export const isCitingFile = (file: string): boolean =>
  (file.startsWith(`${DOCS_DIR}/`) && file !== DECISIONS_PATH) || isUnitTest(file)

/** A file whose spec ids allocate: `specs/`, `docs/` (the ledger too) or a unit test. Pure. */
export const isSpecIdFile = (file: string): boolean =>
  file.startsWith(`${SPECS_DIR}/`) || file.startsWith(`${DOCS_DIR}/`) || isUnitTest(file)

const REPO_ROOT = join(import.meta.dir, '..', '..')
const GIT_TIMEOUT_MS = 60_000
const CONCURRENCY = 8

/** A ledger heading that OPENS with a numeric decision id. */
const DEC_HEADING = /^#{1,6}\s+DEC-(\d+)(?=[:\s]|$)/
/** A decision id named anywhere on a line. */
const DEC_MENTION = /\bDEC-(\d+)\b/g
/** A spec id: an upper-case family and a three-digit number. */
const SPEC_ID = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)-(\d{3})\b/g
/** A family a user may name: upper-case words joined by single dashes. */
/** An ADR file: `docs/architecture/decisions/NNN-slug.md`. */
const ADR_FILE = /^docs\/architecture\/decisions\/(\d{3})-[^/]+\.md$/

const FAMILY = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/

/** What one source (the base, a branch, a worktree) holds. */
export interface IdTally {
  readonly maxDec: number
  /** Highest ADR number among the files of the decisions directory (absent = none seen). */
  readonly maxAdr?: number
  /** Highest number per spec family. */
  readonly families: ReadonlyMap<string, number>
  /** Every id seen written (`DEC-n`, `ADR-nnn`, `FAMILY-nnn`), to end the reservations it covers. */
  readonly held?: ReadonlySet<string>
}

export const EMPTY_TALLY: IdTally = { maxDec: 0, families: new Map() }

/** Tally the DEC headings of ledger lines (whole file, or diff lines with their `+` stripped). Pure. */
export const tallyDecisions = (lines: readonly string[]): number =>
  lines.reduce((max, line) => Math.max(max, Number(DEC_HEADING.exec(line)?.[1] ?? 0)), 0)

/** The highest DEC id NAMED on lines of `docs/` or a unit test (a citation there allocates). Pure. */
export const tallyDecisionCitations = (lines: readonly string[]): number =>
  lines.reduce(
    (max, line) =>
      Math.max(max, ...[...line.matchAll(DEC_MENTION)].map((match) => Number(match[1]))),
    0
  )

/** Tally the spec ids of spec-tree lines. `DEC` and `US` families are not spec ids. Pure. */
export const tallySpecIds = (lines: readonly string[]): ReadonlyMap<string, number> => {
  const families = new Map<string, number>()
  for (const line of lines) {
    for (const match of line.matchAll(SPEC_ID)) {
      const family = match[1] ?? ''
      if (family.startsWith('US-')) continue
      families.set(family, Math.max(families.get(family) ?? 0, Number(match[2])))
    }
  }
  return families
}

/** The highest ADR number among repository paths. Pure. */
export const tallyAdrs = (paths: readonly string[]): number =>
  paths.reduce((max, path) => Math.max(max, Number(ADR_FILE.exec(path)?.[1] ?? 0)), 0)

/**
 * The ids that ledger lines, spec-id lines, decisions-directory paths and
 * citing lines (`docs/`, unit tests) hold, as tokens. Pure.
 */
export const heldIds = (
  decisions: readonly string[],
  specs: readonly string[],
  paths: readonly string[],
  cited: readonly string[] = []
): ReadonlySet<string> => {
  const held = new Set<string>()
  for (const line of decisions) {
    const n = DEC_HEADING.exec(line)?.[1]
    if (n !== undefined) held.add(`DEC-${Number(n)}`)
  }
  for (const line of cited) {
    for (const match of line.matchAll(DEC_MENTION)) held.add(`DEC-${Number(match[1])}`)
  }
  for (const line of specs) {
    for (const match of line.matchAll(SPEC_ID)) held.add(`${match[1]}-${match[2]}`)
  }
  for (const path of paths) {
    const n = ADR_FILE.exec(path)?.[1]
    if (n !== undefined) held.add(`ADR-${n}`)
  }
  return held
}

/** Merge tallies, keeping each maximum. Pure. */
export const mergeTallies = (tallies: readonly IdTally[]): IdTally => {
  const families = new Map<string, number>()
  for (const tally of tallies) {
    for (const [family, n] of tally.families) {
      families.set(family, Math.max(families.get(family) ?? 0, n))
    }
  }
  return {
    maxDec: Math.max(0, ...tallies.map((t) => t.maxDec)),
    maxAdr: Math.max(0, ...tallies.map((t) => t.maxAdr ?? 0)),
    families,
    held: new Set(tallies.flatMap((t) => [...(t.held ?? [])])),
  }
}

/**
 * Split a `git diff --unified=0` into ADDED lines, `+` stripped: the ledger's
 * (`decisions`), those whose spec ids allocate (`specs`: the spec tree, `docs/`,
 * unit tests), those whose DEC citations allocate (`cited`: `docs/` outside the
 * ledger, unit tests), and the files the diff writes. Pure.
 */
export const addedLines = (
  diff: string
): {
  readonly decisions: readonly string[]
  readonly specs: readonly string[]
  readonly cited: readonly string[]
  readonly files: readonly string[]
} => {
  const decisions: string[] = []
  const specs: string[] = []
  const cited: string[] = []
  const files: string[] = []
  let file = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.replace(/^\+\+\+ (?:b\/)?/, '')
      files.push(file)
      continue
    }
    if (!line.startsWith('+')) continue
    if (file === DECISIONS_PATH) decisions.push(line.slice(1))
    if (isSpecIdFile(file)) specs.push(line.slice(1))
    if (isCitingFile(file)) cited.push(line.slice(1))
  }
  return { decisions, specs, cited, files }
}

/** Format the next id of a family. Pure. */
export const nextSpecId = (family: string, max: number): string =>
  `${family}-${String(max + 1).padStart(3, '0')}`

/** Parse `git worktree list --porcelain` into existing worktree paths. Pure over the text. */
export const worktreePaths = (porcelain: string): readonly string[] =>
  porcelain
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))

// ── git reads ───────────────────────────────────────────────────────────────

const run = (args: readonly string[], cwd: string = REPO_ROOT) =>
  git(args, { cwd, timeout: GIT_TIMEOUT_MS, throwOnError: false }).pipe(
    Effect.map((result) => (result.exitCode <= 1 ? result.stdout : ''))
  )

const tallyLines = (lines: {
  readonly decisions: readonly string[]
  readonly specs: readonly string[]
  readonly cited: readonly string[]
  readonly files: readonly string[]
}): IdTally => ({
  maxDec: Math.max(tallyDecisions(lines.decisions), tallyDecisionCitations(lines.cited)),
  maxAdr: tallyAdrs(lines.files),
  families: tallySpecIds(lines.specs),
  held: heldIds(lines.decisions, lines.specs, lines.files, lines.cited),
})

const tallyDiff = (diff: string): IdTally => tallyLines(addedLines(diff))

const DIFF_PATHS = ['--', SPECS_DIR, DOCS_DIR, ...UNIT_TEST_PATHSPECS] as const

const lines = (text: string): readonly string[] => text.split('\n')

const baseTally = (base: string) =>
  Effect.gen(function* () {
    const ledger = yield* run(['show', `${base}:${DECISIONS_PATH}`])
    const specIds = yield* run([
      'grep',
      '-hE',
      '[A-Z]-[0-9]{3}',
      base,
      '--',
      SPECS_DIR,
      DOCS_DIR,
      ...UNIT_TEST_PATHSPECS,
    ])
    const cited = yield* run([
      'grep',
      '-hE',
      'DEC-[0-9]',
      base,
      '--',
      DOCS_DIR,
      `:(exclude)${DECISIONS_PATH}`,
      ...UNIT_TEST_PATHSPECS,
    ])
    const adrs = yield* run(['ls-tree', '--name-only', base, `${ADR_DIR}/`])
    return tallyLines({
      decisions: lines(ledger),
      specs: lines(specIds),
      cited: lines(cited),
      files: lines(adrs),
    })
  })

const branchTally = (base: string, branch: string) =>
  run(['diff', '--unified=0', `${base}...${branch}`, ...DIFF_PATHS]).pipe(Effect.map(tallyDiff))

const worktreeTally = (base: string, path: string) =>
  Effect.gen(function* () {
    const diff = yield* run(['diff', '--unified=0', '--merge-base', base, ...DIFF_PATHS], path)
    const untracked = (yield* run(
      ['ls-files', '--others', '--exclude-standard', ...DIFF_PATHS],
      path
    ))
      .split('\n')
      .filter((file) => file !== '' && existsSync(join(path, file)))
    const untrackedTally = untracked.map((file): IdTally => {
      const content = lines(readFileSync(join(path, file), 'utf8'))
      return tallyLines({
        decisions: file === DECISIONS_PATH ? content : [],
        specs: isSpecIdFile(file) ? content : [],
        cited: isCitingFile(file) ? content : [],
        files: [file],
      })
    })
    return mergeTallies([tallyDiff(diff), ...untrackedTally])
  })

export interface Allocation {
  readonly base: IdTally
  readonly inFlight: IdTally
  readonly branches: number
  readonly worktrees: number
}

export const allocate = (base: string) =>
  Effect.gen(function* () {
    const branches = (yield* run([
      'for-each-ref',
      `--no-merged=${base}`,
      '--format=%(refname:short)',
      'refs/heads',
    ]))
      .split('\n')
      .filter((name) => name !== '')
    const worktrees = worktreePaths(yield* run(['worktree', 'list', '--porcelain'])).filter(
      (path) => existsSync(path)
    )
    const baseIds = yield* baseTally(base)
    const tallies = yield* Effect.all(
      [
        ...branches.map((branch) => branchTally(base, branch)),
        ...worktrees.map((path) => worktreeTally(base, path)),
      ],
      { concurrency: CONCURRENCY }
    )
    return {
      base: baseIds,
      inFlight: mergeTallies(tallies),
      branches: branches.length,
      worktrees: worktrees.length,
    } satisfies Allocation
  })

// ── reservations ────────────────────────────────────────────────────────────

/** The reservation file and its lock, both under the git common dir every worktree shares. */
export const RESERVATIONS_FILE = 'sovrium-id-reservations.json'
export const RESERVATIONS_LOCK = 'sovrium-id-reservations.lock'
/** A reservation nobody has asked for again, nor written, for this long is let go. */
export const RESERVATION_TTL_MS = 72 * 60 * 60 * 1000
/** A lock left behind by a killed run is broken after this long; a real holder keeps it for milliseconds. */
const LOCK_STALE_MS = 30_000
const LOCK_ATTEMPTS = 200
const LOCK_RETRY_MS = 50

/** One reserved id: `key` is `DEC`, `ADR` or a spec family; `at` is when it was last asked for. */
export interface Reservation {
  readonly key: string
  readonly n: number
  readonly worktree: string
  readonly at: number
}

/** What a run claimed for one key. */
export interface Claim {
  readonly n: number
  /** True when the worktree already held it from an earlier run. */
  readonly kept: boolean
}

/** The id token a reservation stands for, as `heldIds` spells it. Pure. */
export const reservationToken = (key: string, n: number): string =>
  key === 'DEC' ? `DEC-${n}` : `${key}-${String(n).padStart(3, '0')}`

/** Parse the reservation file; anything unreadable is no reservation. Pure. */
export const parseReservations = (raw: string | undefined): readonly Reservation[] => {
  if (raw === undefined) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.filter(
    (entry): entry is Reservation =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as Reservation).key === 'string' &&
      Number.isInteger((entry as Reservation).n) &&
      typeof (entry as Reservation).worktree === 'string' &&
      typeof (entry as Reservation).at === 'number'
  )
}

/**
 * Keep only the live reservations: not yet written anywhere the tally reads, in
 * a worktree that still exists, asked for within the TTL. Pure over its inputs.
 */
export const reconcileReservations = (
  entries: readonly Reservation[],
  context: {
    readonly held: ReadonlySet<string>
    readonly worktreeExists: (path: string) => boolean
    readonly now: number
  }
): readonly Reservation[] =>
  entries.filter(
    (entry) =>
      !context.held.has(reservationToken(entry.key, entry.n)) &&
      context.now - entry.at < RESERVATION_TTL_MS &&
      context.worktreeExists(entry.worktree)
  )

/**
 * Claim the next id of `key` for `worktree`: the one it already reserves, or a
 * number past both the written maximum and every live reservation. Pure.
 */
export const claimNext = (
  entries: readonly Reservation[],
  key: string,
  writtenMax: number,
  worktree: string,
  now: number
): { readonly claim: Claim; readonly entries: readonly Reservation[] } => {
  const own = entries.find((entry) => entry.key === key && entry.worktree === worktree)
  if (own !== undefined) {
    return {
      claim: { n: own.n, kept: true },
      entries: entries.map((entry) => (entry === own ? { ...entry, at: now } : entry)),
    }
  }
  const reserved = entries.filter((entry) => entry.key === key).map((entry) => entry.n)
  const n = Math.max(writtenMax, ...reserved) + 1
  return { claim: { n, kept: false }, entries: [...entries, { key, n, worktree, at: now }] }
}

/** The git common dir as an absolute path (git prints it relative from the primary checkout). */
export const resolveCommonDir = (answer: string, cwd: string): string => {
  const dir = answer.trim()
  return isAbsolute(dir) ? dir : resolve(cwd, dir)
}

const isStale = (path: string, now: number): boolean => {
  try {
    return now - statSync(path).mtimeMs > LOCK_STALE_MS
  } catch {
    return false
  }
}

/** Run `body` holding the reservation lock (`mkdir` is the atomic test-and-set). */
const withReservationLock = async <A>(commonDir: string, body: () => A): Promise<A> => {
  const lock = join(commonDir, RESERVATIONS_LOCK)
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
    let acquired = false
    try {
      mkdirSync(lock)
      acquired = true
    } catch (error: unknown) {
      if ((error as { code?: unknown }).code !== 'EEXIST') throw error
      if (isStale(lock, Date.now())) rmSync(lock, { recursive: true, force: true })
    }
    if (acquired) {
      try {
        return body()
      } finally {
        rmSync(lock, { recursive: true, force: true })
      }
    }
    await Bun.sleep(LOCK_RETRY_MS)
  }
  throw new Error(`could not take ${lock} (another run holds it; remove it if no run is live)`)
}

/**
 * Reserve, for `worktree`, the next id of every key in `writtenMax`, under the
 * lock, against the shared reservation file. Returns each key's claim.
 */
export const reserveIds = (
  commonDir: string,
  worktree: string,
  writtenMax: ReadonlyMap<string, number>,
  held: ReadonlySet<string>,
  now: number = Date.now()
): Promise<ReadonlyMap<string, Claim>> =>
  withReservationLock(commonDir, () => {
    const file = join(commonDir, RESERVATIONS_FILE)
    const raw = existsSync(file) ? readFileSync(file, 'utf8') : undefined
    let entries = reconcileReservations(parseReservations(raw), {
      held,
      worktreeExists: existsSync,
      now,
    })
    const claims = new Map<string, Claim>()
    for (const [key, max] of writtenMax) {
      const { claim, entries: after } = claimNext(entries, key, max, worktree, now)
      entries = after
      claims.set(key, claim)
    }
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(entries, undefined, 2)}\n`)
    renameSync(temporary, file)
    return claims
  })

/** The keys a run reserves: DEC, ADR and every NAMED family, with the written maximum of each. Pure. */
export const reservationKeys = (
  allocation: Allocation,
  requested: readonly string[]
): ReadonlyMap<string, number> => {
  const all = mergeTallies([allocation.base, allocation.inFlight])
  return new Map([
    ['DEC', all.maxDec],
    ['ADR', all.maxAdr ?? 0],
    ...requested.map((family): [string, number] => [family, all.families.get(family) ?? 0]),
  ])
}

/** Render the allocation. Pure. */
export const renderAllocation = (
  allocation: Allocation,
  requested: readonly string[],
  claims: ReadonlyMap<string, Claim> = new Map()
): readonly string[] => {
  const all = mergeTallies([allocation.base, allocation.inFlight])
  const note = (key: string): string => {
    const claim = claims.get(key)
    if (claim === undefined) return ''
    return claim.kept ? '  [reserved earlier for this worktree]' : '  [reserved for this worktree]'
  }
  const decNext = claims.get('DEC')?.n ?? all.maxDec + 1
  const decNote =
    allocation.inFlight.maxDec > allocation.base.maxDec
      ? ` (an in-flight branch already holds DEC-${allocation.inFlight.maxDec}; base holds DEC-${allocation.base.maxDec})`
      : ''
  const adrNext = claims.get('ADR')?.n ?? (all.maxAdr ?? 0) + 1
  const adrNote =
    (allocation.inFlight.maxAdr ?? 0) > (allocation.base.maxAdr ?? 0)
      ? ` (an in-flight branch or worktree already holds ADR-${String(allocation.inFlight.maxAdr).padStart(3, '0')})`
      : ''
  const contested = [...allocation.inFlight.families]
    .filter(([family, n]) => n > (allocation.base.families.get(family) ?? 0))
    .map(([family]) => family)
  const families = [...new Set([...contested, ...requested])].toSorted()
  return [
    `Read: the base, ${allocation.branches} unmerged branch(es), ${allocation.worktrees} worktree(s).`,
    '',
    `Next decision id: DEC-${decNext}${decNote}${note('DEC')}`,
    `Next ADR number: ${String(adrNext).padStart(3, '0')}${adrNote}${note('ADR')}`,
    '',
    families.length === 0
      ? 'No spec family has grown on an unmerged branch or worktree; name one to allocate in it.'
      : 'Next spec id per family (every family a branch or worktree has grown, plus those named):',
    ...families.map((family) => {
      const max = all.families.get(family) ?? 0
      const next = claims.get(family)?.n ?? max + 1
      const grown = contested.includes(family) ? '  (grown on an unmerged branch or worktree)' : ''
      return `  ${nextSpecId(family, next - 1)}${max === 0 ? '  (new family)' : ''}${grown}${note(family)}`
    }),
  ]
}

/** Parse arguments: `--base <ref>`, `--from <spec file>`, and family names. */
export const parseArgs = (
  argv: readonly string[],
  readFile: (path: string) => string
): { readonly base: string; readonly families: readonly string[] } => {
  const families: string[] = []
  let base = 'main'
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? ''
    if (arg === '--base') {
      base = argv[(i += 1)] ?? base
    } else if (arg === '--from') {
      families.push(...tallySpecIds(readFile(argv[(i += 1)] ?? '').split('\n')).keys())
    } else if (FAMILY.test(arg.replace(/-\d*$/, ''))) {
      families.push(arg.replace(/-\d*$/, ''))
    } else {
      throw new Error(`unrecognised argument "${arg}" (a family is like APP-TABLES-FIELD)`)
    }
  }
  return { base, families }
}

if (import.meta.main) {
  try {
    const { base, families } = parseArgs(Bun.argv.slice(2), (path) => readFileSync(path, 'utf8'))
    const allocation = await Effect.runPromise(
      allocate(base).pipe(Effect.provide(CommandServiceLive))
    )
    const commonDirAnswer = await Effect.runPromise(
      run(['rev-parse', '--git-common-dir']).pipe(Effect.provide(CommandServiceLive))
    )
    const commonDir = resolveCommonDir(commonDirAnswer.trim() || '.git', REPO_ROOT)
    const all = mergeTallies([allocation.base, allocation.inFlight])
    const claims = await reserveIds(
      commonDir,
      REPO_ROOT,
      reservationKeys(allocation, families),
      all.held ?? new Set()
    )
    renderAllocation(allocation, families, claims).forEach((line) => console.log(line))
  } catch (error: unknown) {
    printStderr(`next-ids: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
