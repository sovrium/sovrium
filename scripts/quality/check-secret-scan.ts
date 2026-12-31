#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Secret Scan — gitleaks finds no key in the tracked files, nor in the commits of
 * a change.
 *
 *   bun run scan:secrets                          # the tracked files, as staged
 *   bun run scan:secrets --commits <range>        # the commits of a git range
 *   bun run scan:secrets --root <repository>      # another checkout, with THIS copy's rules
 *
 * The rules are `.github/gitleaks.toml`, read beside this file and never in the
 * scanned checkout: the `Secret Scan` job runs the base branch's copy on a pull
 * request, so a change cannot loosen what judges it. For the same reason a
 * `gitleaks:allow` comment is ignored and a `.gitleaksignore` file is refused.
 *
 * Every run starts by planting keys ({@link plantedFiles}) in files the
 * configuration has rows for. One that goes unnoticed, or an accepted shape that
 * is reported, ends the run: a scanner that sees nothing would call any tree clean.
 *
 * A finding prints `file:line — rule`, never the value. Nothing is sent anywhere:
 * gitleaks reads files and verifies no key.
 *
 * Not part of `bun run quality` or `gates:lane`. It needs a binary that is no npm
 * dependency and about a minute of every core; `Committed Secrets` reads the
 * prefixed key shapes there on each run. This one runs in CI on every change, and
 * in `bun run public:check` before a public push.
 *
 * It reads text files, not images, fonts, archives or lockfiles.
 *
 * Exit codes: 0 clean, 1 findings, 2 nothing was measured.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import { formatDuration, printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'

const REPO_ROOT = join(import.meta.dir, '..', '..')

export const CONFIG_PATH = '.github/gitleaks.toml'

/** What CI installs (`VERSION` in guards.yml); another version may judge differently. */
export const GITLEAKS_VERSION = '8.30.1'

/**
 * The tracked files take under a minute on a laptop. The slow case is a history of
 * one commit that holds the whole tree: three and a half, and more on a hosted machine.
 */
const SCAN_TIMEOUT_MS = 20 * 60_000

const INSTALL_HINT =
  '`gitleaks` is not on PATH. It is a system binary, not an npm dependency: ' +
  '`brew install gitleaks`, or https://github.com/gitleaks/gitleaks/releases. CI installs its own.'

export interface Finding {
  readonly file: string
  readonly line: number
  readonly rule: string
  readonly commit: string
}

/** The findings of a gitleaks JSON report, without the values. Pure. */
export const readReport = (json: string): readonly Finding[] =>
  (
    JSON.parse(json) as readonly {
      readonly File: string
      readonly StartLine: number
      readonly RuleID: string
      readonly Commit: string
    }[]
  )
    .map((row) => ({
      file: row.File,
      line: row.StartLine,
      rule: row.RuleID,
      commit: row.Commit.slice(0, 10),
    }))
    .toSorted((a, b) => a.file.localeCompare(b.file) || a.line - b.line)

export const printed = (finding: Finding): string =>
  `${finding.file}:${finding.line} — ${finding.rule}` +
  (finding.commit === '' ? '' : ` (commit ${finding.commit})`)

/** A random-looking string that is the same on every run, so the proof never flakes. */
const madeUp = (seed: string, length: number, encoding: 'hex' | 'base64'): string =>
  createHash('sha512')
    .update(`sovrium secret scan ${seed}`)
    .digest(encoding)
    .replace(/[^0-9A-Za-z]/g, '')
    .slice(0, length)

export interface PlantedFile {
  readonly file: string
  readonly text: string
  /** The rules that must report it, one line of the file each; empty when it must pass. */
  readonly rules: readonly string[]
}

/**
 * The planted keys. The first file is one the configuration accepts values in: a
 * key beside them must still be found. The values are built here, because a key
 * written out in this source would be a finding of this very scan.
 */
export const plantedFiles = (): readonly PlantedFile[] => [
  {
    file: 'specs/tables/permissions/write-only-fields.spec.ts',
    text: [
      `const CLIENT_SECRET = '${madeUp('client', 32, 'base64')}'`,
      `const STRIPE = '${['sk', 'live', madeUp('stripe', 24, 'base64')].join('_')}' // gitleaks:allow`,
      `const GITHUB = '${['ghp', madeUp('github', 36, 'base64')].join('_')}'`,
    ].join('\n'),
    rules: ['generic-api-key', 'stripe-access-token', 'github-pat'],
  },
  {
    file: 'src/domain/models/app/planted.test.ts',
    text: `const API_KEY = 'live_${madeUp('unit', 40, 'hex')}'\n`,
    rules: ['generic-api-key'],
  },
  {
    file: 'docs/planted.md',
    text: `api_key: ${madeUp('docs', 40, 'base64')}\n`,
    rules: ['generic-api-key'],
  },
  {
    file: 'specs/accepted.spec.ts',
    text: "const PASSWORD = 'Atelier-Lune-2031'\nconst API_KEY = '1a2b3c4d5e6f7a8b9c0d'\n",
    rules: [],
  },
]

/** Why the planted keys do not prove the scanner, or `[]` when they do. Pure. */
export const plantingFaults = (
  planted: readonly PlantedFile[],
  findings: readonly Finding[]
): readonly string[] =>
  planted.flatMap(({ file, rules }) => {
    const reported = findings.filter((finding) => finding.file === file).map(({ rule }) => rule)
    return [
      ...rules
        .filter((rule) => !reported.includes(rule))
        .map((rule) => `the key planted in ${file} was not reported by ${rule}`),
      ...reported
        .filter((rule) => !rules.includes(rule))
        .map((rule) => `${rule} reported a value of ${file} the configuration accepts`),
    ]
  })

export interface ScanArgs {
  readonly root: string
  readonly commits?: string
}

const USAGE = 'usage: check-secret-scan.ts [--root <repository>] [--commits <git range>]'

/** Pure. A mistyped flag must not read as a scan of the tree that passed. */
export const parseArgs = (argv: readonly string[], root: string = REPO_ROOT): ScanArgs => {
  const [flag, value, ...rest] = argv
  if (flag === undefined) return { root }
  if (value === undefined || value === '' || value.startsWith('-')) throw new Error(USAGE)
  const next = parseArgs(rest, root)
  if (flag === '--root') return { ...next, root: resolve(value) }
  if (flag === '--commits') return { ...next, commits: value }
  throw new Error(USAGE)
}

const scratchFolder = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), 'sovrium-secret-scan-'))),
  (folder) => Effect.sync(() => rmSync(folder, { recursive: true, force: true }))
)

/**
 * One gitleaks run. `source` is `dir .` from the scanned folder, so a path in the
 * report is the repository's and the configuration's rows match it.
 */
const gitleaks = (
  source: readonly [mode: 'dir' | 'git', ...rest: readonly string[]],
  cwd: string,
  scratch: string
) =>
  Effect.gen(function* () {
    const report = join(scratch, 'report.json')
    yield* spawn(
      [
        'gitleaks',
        ...source,
        '--config',
        join(REPO_ROOT, CONFIG_PATH),
        '--ignore-gitleaks-allow',
        '--redact',
        '--no-banner',
        '--no-color',
        '--log-level=error',
        '--exit-code=0',
        '--report-format=json',
        `--report-path=${report}`,
      ],
      { cwd, timeout: SCAN_TIMEOUT_MS }
    )
    const findings = readReport(readFileSync(report, 'utf8'))
    rmSync(report)
    return findings
  })

const git = (root: string, args: readonly string[]) =>
  spawn(['git', '-C', root, ...args], { timeout: 120_000 }).pipe(
    Effect.map((result) => result.stdout)
  )

/** Plant, scan, compare. */
const proveScanner = (scratch: string) =>
  Effect.gen(function* () {
    const folder = join(scratch, 'planted')
    const planted = plantedFiles()
    planted.forEach(({ file, text }) => {
      mkdirSync(dirname(join(folder, file)), { recursive: true })
      writeFileSync(join(folder, file), text)
    })
    return plantingFaults(planted, yield* gitleaks(['dir', '.'], folder, scratch))
  })

const scanCommits = (root: string, range: string, scratch: string) =>
  Effect.gen(function* () {
    const count = Number((yield* git(root, ['rev-list', '--count', range])).trim())
    const findings = yield* gitleaks(['git', '.', `--log-opts=${range}`], root, scratch)
    return { count, what: `commit(s) of ${range}`, findings }
  })

/** The index is written out: what a commit would hold, and no untracked file. */
const scanTree = (root: string, scratch: string) =>
  Effect.gen(function* () {
    const folder = join(scratch, 'tree')
    const count = (yield* git(root, ['ls-files', '-z'])).split('\0').filter(Boolean).length
    yield* git(root, ['checkout-index', '--all', `--prefix=${folder}/`])
    return {
      count,
      what: 'tracked file(s)',
      findings: count === 0 ? [] : yield* gitleaks(['dir', '.'], folder, scratch),
    }
  })

const program = (args: ScanArgs) =>
  Effect.gen(function* () {
    const started = performance.now()
    if (Bun.which('gitleaks') === null) {
      printStderr(`Secret Scan: ${INSTALL_HINT}`)
      return 2
    }
    const version = (yield* spawn(['gitleaks', 'version'])).stdout.trim()
    if (version !== GITLEAKS_VERSION) {
      printStderr(`Secret Scan: gitleaks ${version} here, ${GITLEAKS_VERSION} in CI.`)
    }
    const ignored = yield* git(args.root, ['ls-files', '--', ':(glob)**/.gitleaksignore'])
    if (ignored !== '') {
      printStderr(`Secret Scan: ${ignored.trim()}: exceptions go in ${CONFIG_PATH}, with a reason.`)
      return 1
    }

    const scratch = yield* scratchFolder
    const faults = yield* proveScanner(scratch)
    if (faults.length > 0) {
      faults.forEach((fault) => printStderr(`Secret Scan: ${fault}.`))
      printStderr('Secret Scan: the scanner or its rules are broken. Nothing was measured.')
      return 2
    }

    const { count, what, findings } =
      args.commits === undefined
        ? yield* scanTree(args.root, scratch)
        : yield* scanCommits(args.root, args.commits, scratch)
    if (count === 0) {
      printStderr(`Secret Scan: 0 ${what}. Nothing was measured.`)
      return 2
    }
    const census = `${count} ${what}, in ${formatDuration(Math.round(performance.now() - started))}`
    if (findings.length === 0) {
      console.log(`Secret Scan: no key in ${census}.`)
      return 0
    }
    printStderr(`Secret Scan: ${findings.length} finding(s) in ${census} (values withheld):`)
    findings.forEach((finding) => printStderr(`  ${printed(finding)}`))
    printStderr(
      '\nA real key: revoke it first, then remove it. In a pushed commit it is public already.\n' +
        `A made-up value: the head of ${CONFIG_PATH} says what to do, in order.`
    )
    return 1
  }).pipe(Effect.scoped)

if (import.meta.main) {
  process.exit(
    await Effect.runPromise(
      program(parseArgs(process.argv.slice(2))).pipe(Effect.provide(CommandServiceLive))
    )
  )
}
