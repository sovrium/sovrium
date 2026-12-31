#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run vendor:fetch` — the upstream sources to look things up in (ADR-031).
 *
 *   bun run vendor:fetch                  # every source, skipping what is already there
 *   bun run vendor:fetch --only hono      # one (repeatable)
 *   bun run vendor:fetch --force          # again, whatever is there
 *   bun run vendor:fetch --update-pins    # after a version bump: record the new tags' commits
 *
 * It fills `vendor/`, gitignored, with each repository of
 * `scripts/baselines/vendored-snapshots.json` at the version `package.json` pins.
 * Optional: nothing in this repository reads the folder, only people and agents do.
 *
 *   - A tag can move, a commit cannot: the fetch refuses a tag that does not
 *     point at the recorded commit, and git checks every object by its hash.
 *   - A reading copy: nothing fetched is run, installed or built. The bytes are
 *     the upstream's own, no line-ending rule and no filter applied.
 *   - Each source is fetched beside its place and moved in when complete, so an
 *     interrupted run leaves the finished ones, and the next run does the rest.
 *   - A folder this command did not fetch is never replaced without `--force`.
 *   - It asks the public host anonymously: no credential, no prompt.
 *   - `--update-pins` also rewrites the notice a file of `licenses/` carries word
 *     for word (`notice` in the record), read at the same commit.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { formatDuration, printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn, type CommandError } from '../lib/effect/command-service'
import { NO_LAZY_FETCH } from '../lib/git-env'
import { noticeHash, noticeProblem, withNotice } from '../lib/upstream-notice'
import {
  EXACT_VERSION,
  FETCHED_PATH,
  SNAPSHOTS_PATH,
  VENDOR_DIR,
  pinnedVersion,
  readCopies,
  readFetched,
  readSnapshots,
  tagOf,
  type CopyReading,
  type FetchedCopy,
  type Snapshot,
} from '../lib/vendored-snapshots'

const ROOT = resolve(import.meta.dir, '..', '..')

const USAGE = `Usage: bun run vendor:fetch [--only <name>] [--force] | --update-pins
  Fetches the upstream sources agents read into vendor/ (gitignored, optional).
  --only <name>   only this one (repeatable)
  --force         fetch again, replacing whatever is there
  --update-pins   after a version bump: record the commit of each new tag, fetch nothing`

// A shallow fetch of the largest (bun) moves over 100 MB: give a slow line the time.
const FETCH_TIMEOUT_MS = 30 * 60_000
const LOCAL_TIMEOUT_MS = 10 * 60_000

export class VendorFetchError extends Data.TaggedError('VendorFetchError')<{
  readonly message: string
}> {}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

export type VendorArgs =
  | { readonly kind: 'fetch'; readonly only: readonly string[]; readonly force: boolean }
  | { readonly kind: 'update-pins' }
  | { readonly kind: 'help' }
  | { readonly kind: 'error'; readonly error: string }

/** Pure. */
export const parseVendorArgs = (argv: readonly string[], names: readonly string[]): VendorArgs => {
  if (argv.includes('--help') || argv.includes('-h')) return { kind: 'help' }
  if (argv.includes('--update-pins'))
    return argv.length === 1
      ? { kind: 'update-pins' }
      : { kind: 'error', error: '--update-pins goes alone' }
  const words = argv.flatMap((arg) =>
    arg.startsWith('--only=') ? ['--only', arg.slice('--only='.length)] : [arg]
  )
  const only: string[] = []
  let force = false
  for (let k = 0; k < words.length; k += 1) {
    if (words[k] === '--force') force = true
    else if (words[k] === '--only') {
      k += 1
      const name = words[k]
      if (name === undefined || !names.includes(name))
        return { kind: 'error', error: `--only takes one of: ${names.join(', ')}` }
      only.push(name)
    } else return { kind: 'error', error: `unknown argument "${words[k]}"` }
  }
  return { kind: 'fetch', only, force }
}

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

/** The caller's environment without its own repository, and with no way to ask for a password. */
export const gitEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string> =>
  Object.fromEntries([
    ...Object.entries(env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY'].includes(entry[0])
    ),
    ['GIT_TERMINAL_PROMPT', '0'],
  ])

/** No credential helper and no hook, whatever the machine's git is configured to do. */
const ISOLATED = ['-c', 'credential.helper=', '-c', 'core.hooksPath=/dev/null'] as const

const OFFLINE =
  /could not resolve host|failed to connect|couldn't connect|network is (?:unreachable|down)|connection (?:refused|timed out|reset)|operation timed out/i

/** What to tell the person when git failed on `repository`. Pure. */
export const explainGitFailure = (repository: string, stderr: string): string => {
  const { host } = new URL(repository)
  if (OFFLINE.test(stderr))
    return `${host} did not answer. vendor/ is optional: nothing here needs it, run this again online.`
  const last = stderr
    .split('\n')
    .map((line) => line.trim())
    .findLast((line) => line !== '')
  return `git failed on ${repository}: ${last ?? 'no message'}`
}

const explain = (repository: string, error: CommandError): string =>
  error._tag === 'CommandFailedError'
    ? explainGitFailure(repository, error.stderr)
    : error._tag === 'CommandTimeoutError'
      ? `git did not finish in ${formatDuration(error.timeoutMs)} on ${repository}`
      : 'git could not be started'

const git = (
  snapshot: Pick<Snapshot, 'repository'>,
  cwd: string,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {}
) =>
  spawn(['git', ...ISOLATED, ...args], {
    cwd,
    env: { ...gitEnv(process.env), ...env },
    timeout: args[0] === 'fetch' ? FETCH_TIMEOUT_MS : LOCAL_TIMEOUT_MS,
  }).pipe(
    Effect.map((result) => result.stdout.trim()),
    Effect.mapError(
      (error) => new VendorFetchError({ message: explain(snapshot.repository, error) })
    )
  )

// ---------------------------------------------------------------------------
// One source
// ---------------------------------------------------------------------------

const PARTIAL = '.partial-'
const TREE = 'tree'

/** Files and links under `dir`. By hand: a recursive `readdir` walks into a linked directory. */
export const countFiles = (dir: string): number =>
  readdirSync(dir, { withFileTypes: true }).reduce(
    (count, entry) => count + (entry.isDirectory() ? countFiles(join(dir, entry.name)) : 1),
    0
  )

export type Plan = 'fetch' | 'replace' | 'skip' | 'refuse'

/** What to do about one copy; `intact` is asked only of a copy that reads current. Pure. */
export const planFor = (
  { state }: Pick<CopyReading, 'state'>,
  force: boolean,
  intact: () => boolean
): Plan => {
  if (state === 'absent') return 'fetch'
  if (force || state === 'stale') return 'replace'
  if (state === 'foreign') return 'refuse'
  return intact() ? 'skip' : 'replace'
}

/** One file of `snapshot` at its recorded commit, without the tree around it. */
export const fetchFile = (snapshot: Snapshot, path: string, scratch: string) =>
  Effect.gen(function* () {
    yield* Effect.sync(() => mkdirSync(scratch, { recursive: true }))
    // The filtered fetch brings the commit alone, and `show` then asks the remote for the
    // file: the lazy fetch every other script turns off (`git-env.ts`), in a clone of its own.
    const lazily = { [NO_LAZY_FETCH.name]: '0' }
    const run = (args: readonly string[]) => git(snapshot, scratch, args, lazily)
    yield* run(['init', '--quiet', '--template='])
    yield* run(['remote', 'add', 'origin', snapshot.repository])
    const ref = `refs/tags/${tagOf(snapshot)}`
    yield* run(['fetch', '--quiet', '--depth=1', '--no-tags', '--filter=tree:0', 'origin', ref])
    return yield* run(['show', `${snapshot.commit}:${path}`])
  })

/** Fetch `snapshot` into `<scratch>/tree`, checked against its recorded commit. */
export const fetchSnapshot = (snapshot: Snapshot, scratch: string) =>
  Effect.gen(function* () {
    const tag = tagOf(snapshot)
    const repository = join(scratch, 'repository')
    const tree = join(scratch, TREE)
    yield* Effect.sync(() => mkdirSync(repository, { recursive: true }))
    const run = (args: readonly string[]) => git(snapshot, repository, args)

    yield* run(['init', '--quiet', '--template='])
    yield* run([
      'fetch',
      '--quiet',
      '--depth=1',
      '--no-tags',
      snapshot.repository,
      `refs/tags/${tag}`,
    ])
    const commit = yield* run(['rev-parse', 'FETCH_HEAD^{commit}'])
    if (commit !== snapshot.commit)
      return yield* new VendorFetchError({
        message:
          `the tag ${tag} points at ${commit}, not at ${snapshot.commit} as recorded in ` +
          `${SNAPSHOTS_PATH}. Nothing was written. A release tag that moves is worth a question ` +
          `upstream before the record changes.`,
      })

    // The repository's own attributes file outranks every `.gitattributes` fetched with the tree.
    yield* Effect.sync(() => {
      mkdirSync(join(repository, '.git', 'info'), { recursive: true })
      writeFileSync(
        join(repository, '.git', 'info', 'attributes'),
        '* -text -ident -filter -working-tree-encoding\n'
      )
    })
    yield* run(['read-tree', commit])
    yield* run(['checkout-index', '--all', '--quiet', `--prefix=${tree}/`])
    const listed = yield* run(['ls-files', '--stage'])
    // Mode 160000 is a submodule: an empty place in the tree, no file to write.
    const expected = listed.split('\n').filter((line) => line !== '' && !line.startsWith('160000'))
    const files = yield* Effect.sync(() => countFiles(tree))
    if (files !== expected.length)
      return yield* new VendorFetchError({
        message: `${tag} holds ${expected.length} files and ${files} were written. Nothing was kept.`,
      })
    return { tag, commit, files } satisfies FetchedCopy
  })

/** Put a fetched tree in its place. Recorded first: cut off here, the copy reads absent, never foreign. */
const install = (name: string, copy: FetchedCopy, scratch: string): void => {
  const target = join(ROOT, VENDOR_DIR, name)
  rmSync(target, { recursive: true, force: true })
  const next = { ...readFetched(ROOT), [name]: copy }
  writeFileSync(join(ROOT, FETCHED_PATH), `${JSON.stringify(next, undefined, 2)}\n`)
  renameSync(join(scratch, TREE), target)
}

const say = (line: string): void => void process.stdout.write(`${line}\n`)

/** Fetch, or skip, one source. Succeeds with whether `vendor/<name>` is now at its pin. */
const bringOne = (reading: CopyReading, force: boolean) => {
  const { snapshot, copy } = reading
  const target = join(ROOT, VENDOR_DIR, snapshot.name)
  const label = `${VENDOR_DIR}/${snapshot.name}`
  const plan = planFor(reading, force, () => countFiles(target) === copy?.files)
  if (plan === 'skip') {
    say(`${label}: already at ${tagOf(snapshot)}`)
    return Effect.succeed(true)
  }
  if (plan === 'refuse') {
    printStderr(
      `${label}: this command did not fetch it, so it is left alone. Move it away, or replace it with --force.`
    )
    return Effect.succeed(false)
  }
  const scratch = join(ROOT, VENDOR_DIR, `${PARTIAL}${snapshot.name}`)
  const clear = Effect.sync(() => rmSync(scratch, { recursive: true, force: true }))
  const started = performance.now()
  say(`${label}: fetching ${tagOf(snapshot)}`)
  return clear.pipe(
    Effect.andThen(fetchSnapshot(snapshot, scratch)),
    Effect.tap((fetched) => Effect.sync(() => install(snapshot.name, fetched, scratch))),
    Effect.map((fetched) => {
      say(`${label}: ${fetched.files} files in ${formatDuration(performance.now() - started)}`)
      return true
    }),
    Effect.catchTag('VendorFetchError', (error) =>
      Effect.sync(() => {
        printStderr(`${label}: ${error.message}`)
        return false
      })
    ),
    Effect.ensuring(clear)
  )
}

const fetchAll = (only: readonly string[], force: boolean) =>
  Effect.gen(function* () {
    const wanted = readCopies(ROOT).filter(
      ({ snapshot }) => only.length === 0 || only.includes(snapshot.name)
    )
    mkdirSync(join(ROOT, VENDOR_DIR), { recursive: true })
    const done = yield* Effect.forEach(wanted, (reading) => bringOne(reading, force))
    return done.every(Boolean) ? 0 : 1
  })

// ---------------------------------------------------------------------------
// The record, after a version bump
// ---------------------------------------------------------------------------

/** The commit a tag names, from `git ls-remote <url> <ref> <ref>^{}`: an annotated tag peels. Pure. */
export const commitOfTag = (listing: string): string | undefined => {
  const rows = listing
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((row) => row.length === 2)
  return (rows.find(([, ref]) => ref?.endsWith('^{}')) ?? rows[0])?.[0]
}

/** One snapshot moved to `next`, in the record's text, every other byte kept. Pure. */
export const rewriteRecord = (
  text: string,
  name: string,
  next: Pick<Snapshot, 'version' | 'commit' | 'notice'>
): string => {
  const parsed = JSON.parse(text) as { readonly snapshots: readonly Snapshot[] }
  const old = parsed.snapshots.find((snapshot) => snapshot.name === name)
  if (old === undefined) return text
  const at = text.indexOf(`"name": ${JSON.stringify(name)}`)
  const moved =
    text.slice(0, at) +
    text
      .slice(at)
      .replace(`"version": "${old.version}"`, () => `"version": "${next.version}"`)
      .replace(`"commit": "${old.commit}"`, () => `"commit": "${next.commit}"`)
  const { notice } = next
  if (old.notice === undefined || notice === undefined) return moved
  const { commit, sha256 } = old.notice
  const inside = moved.indexOf('"notice":', at)
  return (
    moved.slice(0, inside) +
    moved
      .slice(inside)
      .replace(`"commit": "${commit}"`, () => `"commit": "${notice.commit}"`)
      .replace(`"sha256": "${sha256}"`, () => `"sha256": "${notice.sha256}"`)
  )
}

/** The notice of `snapshot`, read again from upstream; `undefined` when ours is already it. */
const refreshNotice = (snapshot: Snapshot) =>
  Effect.gen(function* () {
    const { notice, commit } = snapshot
    if (notice === undefined) return undefined
    const path = join(ROOT, notice.file)
    const text = existsSync(path) ? readFileSync(path, 'utf8') : undefined
    if (noticeProblem(notice, commit, text) === undefined) return undefined
    const scratch = mkdtempSync(join(tmpdir(), 'sovrium-notice-'))
    const upstream = yield* fetchFile(snapshot, notice.upstream, scratch).pipe(
      Effect.ensuring(Effect.sync(() => rmSync(scratch, { recursive: true, force: true })))
    )
    const written = text === undefined ? undefined : withNotice(text, upstream)
    if (written === undefined)
      return yield* new VendorFetchError({
        message: `${notice.file} has no two ruled lines to write ${notice.upstream} between. Restore it from git first.`,
      })
    return { path, written, notice: { ...notice, commit, sha256: noticeHash(upstream) } }
  })

const commitAt = (snapshot: Snapshot, tag: string) =>
  Effect.gen(function* () {
    const ref = `refs/tags/${tag}`
    const listing = yield* git(snapshot, ROOT, ['ls-remote', snapshot.repository, ref, `${ref}^{}`])
    const commit = commitOfTag(listing)
    if (commit === undefined)
      return yield* new VendorFetchError({
        message: `${snapshot.repository} has no tag ${tag}. If its naming changed, change \`tag\` in ${SNAPSHOTS_PATH}.`,
      })
    return commit
  })

const updatePins = Effect.gen(function* () {
  const packageJson = readFileSync(join(ROOT, 'package.json'), 'utf8')
  const moved = yield* Effect.forEach(readSnapshots(ROOT), (snapshot) =>
    Effect.gen(function* () {
      const version = pinnedVersion(packageJson, snapshot.pin)
      if (version === undefined || !EXACT_VERSION.test(version))
        return yield* new VendorFetchError({
          message: `package.json pins ${snapshot.pin} at ${version ?? 'nothing'}, not at one exact version`,
        })
      const bumped = version !== snapshot.version
      const commit = bumped
        ? yield* commitAt(snapshot, tagOf({ ...snapshot, version }))
        : snapshot.commit
      const next = { ...snapshot, version, commit }
      const refreshed = yield* refreshNotice(next)
      if (refreshed !== undefined)
        return [{ from: tagOf(snapshot), next: { ...next, notice: refreshed.notice }, refreshed }]
      return bumped ? [{ from: tagOf(snapshot), next, refreshed }] : []
    })
  )
  const changes = moved.flat()
  const path = join(ROOT, SNAPSHOTS_PATH)
  if (changes.length === 0) {
    say(`${SNAPSHOTS_PATH} already matches package.json.`)
    return 0
  }
  writeFileSync(
    path,
    changes.reduce(
      (text, { next }) => rewriteRecord(text, next.name, next),
      readFileSync(path, 'utf8')
    )
  )
  for (const { from, next, refreshed } of changes) {
    if (from !== tagOf(next)) say(`${next.name}: ${from} -> ${tagOf(next)} (${next.commit})`)
    if (refreshed === undefined) continue
    writeFileSync(refreshed.path, refreshed.written)
    say(`${refreshed.notice.file}: now ${refreshed.notice.upstream} of ${tagOf(next)}.`)
    say('  Read its diff, a new row can bring an obligation. Then `bun run build:licenses`.')
  }
  say(`Commit ${SNAPSHOTS_PATH} with the bump. \`bun run vendor:fetch\` brings the sources.`)
  return 0
}).pipe(
  Effect.catchTag('VendorFetchError', (error) =>
    Effect.sync(() => {
      printStderr(`vendor:fetch: ${error.message}`)
      return 1
    })
  )
)

const main = async (): Promise<number> => {
  const args = parseVendorArgs(
    process.argv.slice(2),
    readSnapshots(ROOT).map((snapshot) => snapshot.name)
  )
  if (args.kind === 'help') {
    say(USAGE)
    return 0
  }
  if (args.kind === 'error') {
    printStderr(`vendor:fetch: ${args.error}\n${USAGE}`)
    return 2
  }
  const program = args.kind === 'update-pins' ? updatePins : fetchAll(args.only, args.force)
  return await Effect.runPromise(program.pipe(Effect.provide(CommandServiceLive)))
}

if (import.meta.main) process.exit(await main())
