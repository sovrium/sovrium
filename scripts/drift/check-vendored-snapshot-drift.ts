#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Vendored Snapshot Drift — the upstream sources `bun run vendor:fetch` brings
 * are the versions this repository installs, and none of them is committed
 * (ADR-031).
 *
 * `scripts/baselines/vendored-snapshots.json` records one version and one commit
 * per upstream. A bump that leaves it behind hands agents the source of a
 * version nobody runs, so four things are held, from tracked files only:
 *
 *   1. The recorded version is the one `package.json` pins, and that pin is
 *      exact: a range names no one tag.
 *   2. Every package of the row resolves to that version in `bun.lock`.
 *   3. No file is tracked under `vendor/`. Every other tool skips that folder,
 *      so a committed file there would be read by no gate at all.
 *   4. A `notice` of the record is still that upstream's: read at the recorded
 *      commit, and carried word for word by its file under `licenses/`. The
 *      binary redistributes it, and one a bump left behind names the wrong
 *      libraries.
 *
 * It never opens `vendor/`: the folder is optional and local, so its state is
 * `bun run doctor`'s to report, and this check says the same thing on CI as on a
 * machine that has it. Whether the recorded commit is the one the tag points at
 * needs the network: `vendor:fetch` refuses a tag that moved, and
 * `--update-pins` is the only writer of the commit.
 *
 * Skip flag: `--skip-vendored-snapshot-drift`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { NOTICE_RULE, noticeHash, noticeProblem } from '../lib/upstream-notice'
import {
  EXACT_VERSION,
  pinnedVersion,
  readSnapshots,
  tagOf,
  VENDOR_DIR,
  type Snapshot,
} from '../lib/vendored-snapshots'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-vendored-snapshot-drift'
const LOCKFILE_PATH = 'bun.lock'

/** The five of ADR-031. Lowered only in the commit that drops one on purpose. */
export const MIN_SNAPSHOTS = 5

/** Bun's, which the binary carries. Lowered only in the commit that stops redistributing it. */
export const MIN_NOTICES = 1

/** Tracked for certain, so a listing without it is a listing that did not work. */
const WITNESS = 'package.json'

export interface SnapshotInput {
  readonly snapshots: readonly Snapshot[]
  readonly packageJson: string
  /** Version per package name, from `bun.lock`; `null` when it has no top-level entry. */
  readonly installed: Readonly<Record<string, string | null>>
  /** `git ls-files -- vendor package.json`. */
  readonly tracked: readonly string[]
  /** Text per `notice.file` of the record; `undefined` when there is no such file. */
  readonly notices: Readonly<Record<string, string | undefined>>
}

/**
 * The version `bun.lock` resolves for each name, `null` when it has no top-level
 * entry. Parsed, not searched: the raw text also names versions inside other
 * packages' `peerDependencies`. It is JSONC, which `Bun.YAML` reads.
 */
export const resolveInstalledVersions = (
  lockContent: string,
  names: readonly string[]
): Readonly<Record<string, string | null>> => {
  const parsed = Bun.YAML.parse(lockContent) as { readonly packages?: unknown } | null
  const packages = parsed?.packages
  if (typeof packages !== 'object' || packages === null)
    throw new Error(`${LOCKFILE_PATH} has no \`packages\` map`)
  const table = packages as Readonly<Record<string, unknown>>
  return Object.fromEntries(
    names.map((name) => {
      const entry = table[name]
      const descriptor: unknown = Array.isArray(entry) ? entry[0] : undefined
      // `<name>@<version>`, and the name may itself start with `@`.
      const at = typeof descriptor === 'string' ? descriptor.lastIndexOf('@') : -1
      return [name, at > 0 ? (descriptor as string).slice(at + 1) : null]
    })
  )
}

const FIX = [
  '  After a version bump, record the new tag in the same commit:',
  '',
  '    bun run vendor:fetch --update-pins',
].join('\n')

const NOTICE_FIX = [
  '  Never edit a notice by hand. This rewrites it from upstream, then embeds it:',
  '',
  '    bun run vendor:fetch --update-pins && bun run build:licenses',
].join('\n')

const SAMPLE = {
  upstream: 'LICENSE',
  file: 'licenses/sample.txt',
  commit: 'a'.repeat(40),
  sha256: noticeHash('| a | MIT |'),
}
const framed = (body: string): string =>
  `Ours.\n\n${NOTICE_RULE}\n${body}\n\n${NOTICE_RULE}\n\nMIT.\n`

interface NoticeProbe {
  readonly commit: string
  readonly text: string
}

const NOTICE_CANARIES: readonly Canary<NoticeProbe>[] = [
  {
    name: 'a notice as upstream wrote it',
    input: { commit: SAMPLE.commit, text: framed('| a | MIT |') },
    expect: 'silent',
    why: 'Every notice reads as drifted, so a red says nothing about the licence file.',
  },
  {
    name: 'one row reworded',
    input: { commit: SAMPLE.commit, text: framed('| a | ISC |') },
    expect: 'flag',
    why: 'The words are no longer compared: a stale or edited notice would ship as verbatim.',
  },
  {
    name: 'a bump that kept the old notice',
    input: { commit: 'b'.repeat(40), text: framed('| a | MIT |') },
    expect: 'flag',
    why: 'The commit is no longer compared: a bump would keep the notice of the version before.',
  },
]

const pinProblems = (snapshot: Snapshot, packageJson: string): readonly string[] => {
  const pinned = pinnedVersion(packageJson, snapshot.pin)
  if (pinned === undefined)
    return [`  [not pinned] ${snapshot.name}: package.json has no \`${snapshot.pin}\``]
  if (!EXACT_VERSION.test(pinned))
    return [`  [not exact] ${snapshot.name}: package.json pins ${snapshot.pin} at \`${pinned}\``]
  return pinned === snapshot.version
    ? []
    : [
        `  [version drift] ${snapshot.name}: recorded at ${snapshot.version}, package.json pins ${pinned}`,
      ]
}

const lockProblems = (
  snapshot: Snapshot,
  installed: SnapshotInput['installed']
): readonly string[] =>
  snapshot.packages.flatMap((name) => {
    const version = installed[name] ?? null
    if (version === snapshot.version) return []
    return version === null
      ? [`  [not installed] ${snapshot.name}: \`${name}\` has no top-level entry in bun.lock`]
      : [
          `  [version drift] ${snapshot.name}: recorded at ${snapshot.version}, bun.lock resolves \`${name}\` to ${version}`,
        ]
  })

/** Pure. */
export const evaluateVendoredSnapshots = (input: SnapshotInput): DriftOutcome => {
  const { snapshots, packageJson, installed, tracked, notices } = input
  assertFloors([
    {
      check: CHECK,
      name: 'snapshot(s) recorded',
      actual: snapshots.length,
      min: MIN_SNAPSHOTS,
      why: 'A shorter record passes by checking less. Lower MIN_SNAPSHOTS in the commit that drops one.',
    },
    {
      check: CHECK,
      name: 'redistributed notice(s) recorded',
      actual: snapshots.filter(({ notice }) => notice !== undefined).length,
      min: MIN_NOTICES,
      why: 'With no `notice` in the record, a licence file a bump left behind passes unread.',
    },
    {
      check: CHECK,
      name: `listing(s) of ${WITNESS}`,
      actual: tracked.filter((path) => path === WITNESS).length,
      min: 1,
      why: '`git ls-files` did not answer, so "nothing tracked under vendor/" means nothing.',
    },
  ])
  const versions = snapshots.flatMap((snapshot) => [
    ...pinProblems(snapshot, packageJson),
    ...lockProblems(snapshot, installed),
  ])
  const drifted = snapshots.flatMap(({ name, commit, notice }) => {
    const problem =
      notice === undefined ? undefined : noticeProblem(notice, commit, notices[notice.file])
    return problem === undefined ? [] : [`  [notice] ${name}: ${problem}`]
  })
  const committed = tracked.filter((path) => path !== WITNESS)
  if (versions.length === 0 && drifted.length === 0 && committed.length === 0)
    return {
      ok: true,
      report: `Vendored Snapshot Drift: ${snapshots.map(tagOf).join(', ')}, each the version installed.`,
    }
  return {
    ok: false,
    report: [
      ...(versions.length > 0
        ? ['The recorded upstream sources are not the versions installed:', ...versions, '', FIX]
        : []),
      ...(drifted.length > 0
        ? ['A redistributed notice is not the installed version’s:', ...drifted, '', NOTICE_FIX]
        : []),
      ...(committed.length > 0
        ? [
            `${committed.length} file(s) are tracked under ${VENDOR_DIR}/, first ${committed[0]}.`,
            '  It is a local reading copy, never committed: `git rm -r --cached vendor`.',
          ]
        : []),
    ].join('\n'),
  }
}

/** Quoted by git when a name holds a non-ASCII byte, which counting does not mind. */
const listTracked = (): Promise<readonly string[]> =>
  Effect.runPromise(
    spawn(['git', 'ls-files', '--', VENDOR_DIR, WITNESS], { cwd: REPO_ROOT, timeout: 30_000 }).pipe(
      Effect.map((result) => result.stdout.split('\n').filter((line) => line !== '')),
      Effect.provide(CommandServiceLive)
    )
  )

export const runVendoredSnapshotDrift = async (): Promise<DriftOutcome> => {
  runCanaries(
    CHECK,
    NOTICE_CANARIES,
    ({ commit, text }) => noticeProblem(SAMPLE, commit, text) !== undefined
  )
  const snapshots = readSnapshots(REPO_ROOT)
  const noticeFiles = snapshots.flatMap(({ notice }) => (notice === undefined ? [] : [notice.file]))
  const names = snapshots.flatMap((snapshot) => snapshot.packages)
  const outcome = evaluateVendoredSnapshots({
    snapshots,
    packageJson: readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'),
    installed: resolveInstalledVersions(
      readFileSync(join(REPO_ROOT, LOCKFILE_PATH), 'utf8'),
      names
    ),
    tracked: await listTracked(),
    notices: Object.fromEntries(
      noticeFiles.map((file) => {
        const path = join(REPO_ROOT, file)
        return [file, existsSync(path) ? readFileSync(path, 'utf8') : undefined]
      })
    ),
  })
  censusLine(CHECK, [
    `${snapshots.length} snapshot(s), ${names.length} package(s) read in bun.lock`,
    `${noticeFiles.length} notice(s) compared, ${canaryCensus(NOTICE_CANARIES)}`,
    'not covered: whether a tag still points at its recorded commit (vendor:fetch), the state of a local vendor/ (doctor), the words of the other files of licenses/',
  ])
  return outcome
}

if (import.meta.main) {
  const outcome = await runVendoredSnapshotDrift()
  if (outcome.ok) console.log(outcome.report)
  else printStderr(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
