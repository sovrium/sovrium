#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Config Compatibility Corpus — every config Sovrium ever published still
 * validates, or is refused with a message that names its replacement.
 *
 * ## Why
 *
 * Sovrium stays on 0.x (ADR-039), and 0.x is where a config surface breaks
 * people quietly: a key is removed, the author upgrades, and `sovrium validate`
 * answers `Unknown property 'groupBy'` followed by a list of the keys that ARE
 * accepted — which names the offence and not the remedy. A removal ships with a
 * migration message for every key (`removed-keys.ts` beside each component).
 * This gate holds that bar for every change, against real configs.
 *
 * ## The corpus
 *
 * 1. **Live** — every `src/templates/<slug>/app.yaml`, validated in
 *    place through the CLI so `$ref` partials resolve exactly as an operator's
 *    do, plus the README's quick-start config. These must be VALID.
 * 2. **Frozen** — `scripts/baselines/config-corpus/<version>/*.yaml`: the
 *    public example configs of a past release, `$ref`-resolved into one file
 *    each and stored ONCE (`--freeze`), beside a copy of the skill directories
 *    and asset files they name. Each must validate, OR be refused with every
 *    problem naming its replacement. A frozen file is never edited:
 *    `scripts/baselines/config-corpus.json` holds its sha256, and a changed
 *    digest fails the gate. A snapshot that stops validating is the evidence
 *    this gate exists to keep; editing it to green would destroy that evidence.
 *    Sample addresses and phone numbers in it are reserved ones:
 *    `Public Content` reads this folder too.
 * 3. **Removed-key probes** — every row of the removed-key tables in every
 *    `## Upgrading from <x.y>` section whose `<x.y>` is the OLDEST frozen
 *    release or later — across every `src/docs/guides/upgrade-*.md` page, the
 *    main guide `upgrade-rollback.md` first — has a probe below: a minimal config carrying the removed key (a page component,
 *    or a top-level fragment such as an `automations` entry), which must be
 *    refused naming the replacement the row's right column names, and its
 *    control (the same config without the key), which must be valid. A guide
 *    row with no probe fails, and so does a probe whose row is gone.
 *
 * ## What "names the replacement" means, mechanically
 *
 * The refusal is parsed into problems (two-space headline, four-space detail):
 *
 * - an `Unknown …` problem passes only when it carries a migration line — any
 *   detail other than `at <path>` and `Accepted here: …`. A bare
 *   `Unknown property` with only the accepted-keys list FAILS;
 * - any other problem passes only when it says what changed: it contains one
 *   of {@link MIGRATION_MARKERS}. A refusal that names no replacement — a new
 *   rule that turns a published config red without saying why — FAILS.
 *
 * ## Not covered
 *
 * `sovrium validate` stops at its first failing phase, so a frozen config is
 * judged on the problems that phase reports; a second break hidden behind the
 * first is seen only once the first is gone. Runtime behaviour is not
 * compared: a config that still validates but renders or stores differently
 * passes. Configs outside this repository are not read.
 *
 * Usage:
 *   bun run scripts/drift/check-config-compatibility.ts
 *   bun run scripts/drift/check-config-compatibility.ts --freeze 0.32
 *   bun run scripts/drift/check-config-compatibility.ts --freeze 0.30 --from-ref v0.30.0
 */

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve, sep } from 'node:path'
import * as Effect from 'effect/Effect'
import { loadSchemaFromFile } from '@/infrastructure/config/file-loader'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { expectedTexts, syncTargets } from '../build/generate-file-structure-doc'
import {
  pendingEntries,
  probeEntries,
  writeJson,
  type Entry,
} from '../lib/drift/config-compatibility-entries'
import { PENDING_PROBES, PROBES, probesForRow } from '../lib/drift/config-compatibility-probes'
import { probeApp, TABLE } from '../lib/drift/config-compatibility-probes/shapes'
import {
  declaredPaths,
  freezeDeclaredFiles,
  frozenDeclaredFiles,
} from '../lib/drift/config-corpus-files'
import { assertFloors } from '../lib/drift/floors'
import {
  compareVersions,
  duplicateRows,
  inWindow,
  newestSection,
  parseGuideRows,
  parseGuideSections,
  upgradeGuideFiles,
  type GuideRow,
} from '../lib/drift/upgrade-guide'
import { CommandServiceLive, CommandTimeoutError, spawn } from '../lib/effect/command-service'
import { TEMPLATES_ROOT, templatesRootAbsolute } from '../lib/template-root'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

const ROOT = resolve(import.meta.dir, '..', '..')
const TEMPLATES = templatesRootAbsolute()
const README = join(ROOT, 'README.md')
const CORPUS_DIR = join(ROOT, 'scripts', 'baselines', 'config-corpus')
const MANIFEST = join(ROOT, 'scripts', 'baselines', 'config-corpus.json')
const GUIDES_DIR = join(ROOT, 'src', 'docs', 'guides')
/**
 * The upgrade guide's pages: `upgrade-rollback.md` first, then every other
 * `upgrade-*.md` (one page per release since the manual's AI-first rewrite).
 */
export const upgradeGuides = (): readonly string[] => upgradeGuideFiles(GUIDES_DIR)

/**
 * The fewest `## Upgrading from` sections a healthy read finds. Sections only grow (a release adds
 * its own, old ones move, they are not deleted), so a reading below this is a glob that lost its
 * pages or a heading grammar that stopped matching.
 */
export const MIN_UPGRADE_SECTIONS = 40
const CLI = join(ROOT, 'src', 'cli', 'index.ts')
const TAG = 'config-compat'

/** At most this many `sovrium validate` children in flight. */
const CONCURRENCY = 6
/** One `validate` takes well under a second; this is a runaway-catcher. */
const VALIDATE_TIMEOUT_MS = 60_000

/** Words that make a non-`Unknown` refusal a migration message. */
export const MIGRATION_MARKERS: readonly string[] = [
  'has been removed',
  'was removed',
  'no longer',
  'is now',
  'instead',
  // An imperative remedy: "Declare the form in `forms[]` and place it with …".
  'declare ',
  'replace ',
  'move ',
  'rename ',
]

// ─── Parsing a refusal ────────────────────────────────────────────────────────

export interface RefusalProblem {
  readonly headline: string
  readonly details: readonly string[]
}

/**
 * The problems of one `sovrium validate` report. A problem headline is indented
 * two spaces, its details four; file headings (no indent), the `Error:` line
 * and the `N problems` count are structure, not problems.
 */
export const parseRefusal = (output: string): readonly RefusalProblem[] =>
  output.split('\n').reduce<readonly RefusalProblem[]>((problems, line) => {
    if (/^ {2}\S/.test(line)) return [...problems, { headline: line.trim(), details: [] }]
    const last = problems.at(-1)
    if (/^ {4,}\S/.test(line) && last !== undefined) {
      return [...problems.slice(0, -1), { ...last, details: [...last.details, line.trim()] }]
    }
    return problems
  }, [])

/** Why one problem does NOT name a replacement, or `undefined` when it does. */
export const unnamedReason = (problem: RefusalProblem): string | undefined => {
  if (problem.headline.startsWith('Unknown ')) {
    const migration = problem.details.filter(
      (detail) => !detail.startsWith('at ') && !detail.startsWith('Accepted here:')
    )
    return migration.length > 0
      ? undefined
      : 'a bare unknown-key refusal: it names the offence and lists the accepted keys, not the replacement'
  }
  const text = [problem.headline, ...problem.details].join(' ').toLowerCase()
  return MIGRATION_MARKERS.some((marker) => text.includes(marker))
    ? undefined
    : 'a refusal that says nothing changed: no replacement is named'
}

/**
 * Why a run produced no verdict. Kept apart because each one means something
 * else on a busy machine: a timeout is load until it repeats, a crash or a
 * spawn failure is the machine, and unparseable output is the report shape
 * changing under this parser.
 */
export type BrokenCause = 'timed-out' | 'spawn-failed' | 'crashed' | 'unparseable'

export type Verdict =
  | { readonly kind: 'valid' }
  | { readonly kind: 'refused'; readonly problems: readonly RefusalProblem[] }
  | { readonly kind: 'broken'; readonly cause: BrokenCause; readonly detail: string }

/** The first lines of a child's output, for a report. */
const head = (output: string): string => output.trim().split('\n').slice(0, 6).join('\n')

/**
 * Classify one `validate` run. A refusal with no parseable problem is BROKEN,
 * not named: `crashed` when a signal (or a 128+signum exit) ended the child,
 * `unparseable` when it exited on its own and printed nothing this parser reads.
 */
export const classify = (
  exitCode: number,
  output: string,
  signal: string | null = null
): Verdict => {
  if (exitCode === 0) return { kind: 'valid' }
  const problems = parseRefusal(output)
  if (problems.length > 0) return { kind: 'refused', problems }
  if (signal !== null || exitCode >= 128) {
    const by = signal === null ? `exit ${exitCode}` : `signal ${signal} (exit ${exitCode})`
    return { kind: 'broken', cause: 'crashed', detail: `killed by ${by}\n${head(output)}`.trim() }
  }
  return { kind: 'broken', cause: 'unparseable', detail: head(output) }
}

/** The verdict for a `validate` that never produced a result at all. */
export const verdictForCommandError = (error: unknown): Verdict =>
  error instanceof CommandTimeoutError
    ? {
        kind: 'broken',
        cause: 'timed-out',
        detail: `sovrium validate did not finish within ${error.timeoutMs} ms`,
      }
    : {
        kind: 'broken',
        cause: 'spawn-failed',
        detail: `could not run sovrium validate: ${String(error)}`,
      }

/** True when this run's verdict is a timeout. */
const timedOut = (result: { readonly verdict: Verdict }): boolean =>
  result.verdict.kind === 'broken' && result.verdict.cause === 'timed-out'

/**
 * Run once more when, and only when, the first run timed out. A timeout on a
 * loaded machine is the one broken verdict a second run can honestly clear;
 * a crash, a spawn failure or unparseable output is reported as it is. A second
 * timeout stays red, and says it was retried.
 */
export const retryOnTimeout = <A extends { readonly verdict: Verdict }, E, R>(
  run: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  run.pipe(
    Effect.filterOrElse(
      (first) => !timedOut(first),
      () =>
        run.pipe(
          Effect.map((second) =>
            second.verdict.kind === 'broken' && second.verdict.cause === 'timed-out'
              ? {
                  ...second,
                  verdict: {
                    ...second.verdict,
                    detail: `${second.verdict.detail} (retried once; timed out again)`,
                  },
                }
              : second
          )
        )
    )
  )

/** True when a signal (or a 128+signum exit) ended the child: the machine stopped it. */
export const signalKilled = (result: { readonly verdict: Verdict }): boolean =>
  result.verdict.kind === 'broken' && result.verdict.cause === 'crashed'

/**
 * Re-run, once and one at a time, every child a signal ended during the
 * parallel pass. A child killed under load (the kernel reclaiming memory from
 * a crowded machine) is not a verdict about the config; a re-run alone, after
 * the batch, is the quietest moment this gate can offer it. A crash that
 * repeats stays red and says it was re-run, so a config that kills `validate`
 * every time still fails. Every other result is returned as it is.
 */
export const rerunSignalKilled = <A extends { readonly verdict: Verdict }, E, R>(
  results: readonly A[],
  rerun: (first: A) => Effect.Effect<A, E, R>
): Effect.Effect<readonly A[], E, R> =>
  Effect.forEach(
    results,
    (first) =>
      signalKilled(first)
        ? rerun(first).pipe(
            Effect.map((second) =>
              second.verdict.kind === 'broken' && second.verdict.cause === 'crashed'
                ? {
                    ...second,
                    verdict: {
                      ...second.verdict,
                      detail: `${second.verdict.detail}\n(re-run once, alone, after the parallel pass; killed again)`,
                    },
                  }
                : second
            )
          )
        : Effect.succeed(first),
    { concurrency: 1 }
  )

/** What each cause reads as in a finding. */
const BROKEN_CAUSE_TEXT: Readonly<Record<BrokenCause, string>> = {
  'timed-out': 'the child timed out',
  'spawn-failed': 'the child could not be spawned',
  crashed: 'the child crashed',
  unparseable: 'the child printed output this parser cannot read',
}

// ─── Citing a row's replacement ─────────────────────────────────────────────

/** The backticked tokens of a cell: `forms[].fieldGroups`, `kanban`, … */
export const backticked = (text: string): readonly string[] =>
  [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '').filter((t) => t.length > 0)

/** `forms[].onSuccess` → `onSuccess`. */
const lastSegment = (token: string): string => token.split('.').at(-1) ?? token

/**
 * A token holding a `<placeholder>` as a pattern over cited tokens —
 * `design.components.<its new name>` matches `design.components.empty`. Pure.
 */
const placeholderPattern = (token: string): RegExp | undefined =>
  /<[^>]+>/.test(token)
    ? new RegExp(
        `^${token
          .split(/<[^>]+>/)
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('[^`\\s]+')}$`
      )
    : undefined

/** `type: separator` → `['type', 'separator']`; anything else → `undefined`. */
const keyValue = (token: string): readonly [string, string] | undefined => {
  const match = /^([\w.[\]-]+):\s+(\S.*)$/.exec(token)
  return match === null ? undefined : [match[1] ?? '', match[2] ?? '']
}

/**
 * Does the refusal cite the row's replacement? A row naming no token (its
 * replacement is "nothing") is satisfied by the migration check alone. A token
 * counts when it, or its last dotted segment, appears backticked in the output
 * — `forms[].onSuccess` is cited by a message that says `onSuccess` lives in
 * `forms[]`.
 */
export const citesReplacement = (row: GuideRow, output: string): boolean => {
  const tokens = backticked(row.replaceWith)
  if (tokens.length === 0) return true
  // A cited `align: start` also cites `align` and `start`, the two halves a
  // row may name apart (`align` on a `bubble` (`start` or `end`)).
  const cited = new Set(backticked(output).flatMap((c) => [c, ...(keyValue(c) ?? [])]))
  // `forms[].fields[]` is cited by `forms[].fields[].visibleWhen`: the
  // message names the exact destination key inside the container the row names.
  // A `key: value` token is cited whole, or by both halves backticked apart —
  // "rename the `type` to `separator`" cites `type: separator`.
  return tokens.some((token) => {
    const pair = keyValue(token)
    const pattern = placeholderPattern(token)
    return (
      cited.has(token) ||
      cited.has(lastSegment(token)) ||
      [...cited].some((c) => c.startsWith(`${token}.`)) ||
      (pair !== undefined && cited.has(pair[0]) && cited.has(pair[1])) ||
      (pattern !== undefined && [...cited].some((c) => pattern.test(c)))
    )
  })
}

// ─── The frozen corpus and its manifest ───────────────────────────────────────

type Manifest = Readonly<Record<string, string>>

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex')

/** The frozen releases, oldest first: the directory names under the corpus. */
export const frozenVersions = (): readonly string[] =>
  existsSync(CORPUS_DIR)
    ? readdirSync(CORPUS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^\d+(?:\.\d+)*$/.test(entry.name))
        .map((entry) => entry.name)
        .sort(compareVersions)
    : []

/** Every upgrade guide page, read, the main guide first. Throws when the main guide is missing. */
export const readGuides = (): readonly string[] =>
  upgradeGuides().map((path) => readFileSync(path, 'utf8'))

/** Every frozen file, as `<version>/<file>`, sorted. */
const frozenFiles = (): readonly string[] =>
  existsSync(CORPUS_DIR)
    ? readdirSync(CORPUS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .flatMap((dir) =>
          readdirSync(join(CORPUS_DIR, dir.name))
            .filter((file) => file.endsWith('.yaml'))
            .map((file) => `${dir.name}/${file}`)
        )
        .sort()
    : []

const readManifest = (): Manifest =>
  existsSync(MANIFEST) ? (JSON.parse(readFileSync(MANIFEST, 'utf8')) as Manifest) : {}

/** Files whose bytes no longer match the digest they were frozen with, or that the manifest does not know. */
export const manifestFindings = (
  files: readonly string[],
  manifest: Manifest,
  digest: (file: string) => string
): readonly string[] => [
  ...files.flatMap((file) => {
    const expected = manifest[file]
    if (expected === undefined)
      return [`${file}: not in the manifest — freeze with --freeze, never by hand`]
    return digest(file) === expected
      ? []
      : [`${file}: EDITED since it was frozen — a frozen config is evidence; restore it from git`]
  }),
  ...Object.keys(manifest)
    .filter((file) => !files.includes(file))
    .map((file) => `${file}: in the manifest but missing on disk — restore it from git`),
]

// ─── Running `sovrium validate` ───────────────────────────────────────────────

interface Result {
  readonly entry: Entry
  readonly verdict: Verdict
  readonly output: string
}

const validateOnce = (entry: Entry): Effect.Effect<Result> =>
  spawn(['bun', 'run', CLI, 'validate', entry.path], {
    cwd: ROOT,
    timeout: VALIDATE_TIMEOUT_MS,
    throwOnError: false,
  }).pipe(
    Effect.map((result) => {
      const output = `${result.stdout}\n${result.stderr}`
      return { entry, verdict: classify(result.exitCode, output, result.signal), output }
    }),
    Effect.catch((error) =>
      Effect.succeed<Result>({ entry, verdict: verdictForCommandError(error), output: '' })
    ),
    Effect.provide(CommandServiceLive)
  )

const validate = (entry: Entry): Effect.Effect<Result> => retryOnTimeout(validateOnce(entry))

/** Why one result breaks the compatibility promise, or `undefined`. */
export const judge = (entry: Entry, verdict: Verdict, output: string): string | undefined => {
  if (verdict.kind === 'broken')
    return `validate produced no readable verdict — ${BROKEN_CAUSE_TEXT[verdict.cause]}:\n      ${verdict.detail.split('\n').join('\n      ')}`
  if (entry.expect === 'canary') {
    return verdict.kind === 'refused' &&
      verdict.problems.some((p) => unnamedReason(p) !== undefined)
      ? undefined
      : 'CANARY: a nonsense key was not read as a bare refusal, so this gate cannot see one — ' +
          'the report shape of `sovrium validate` changed; update parseRefusal'
  }
  if (entry.expect === 'pending') {
    return verdict.kind === 'valid'
      ? undefined
      : "the pending probe's key is REFUSED now, but the upgrade guide has no row for it: write " +
          'the row with this left cell verbatim (or re-key the probe in config-compatibility-probes/pending.ts):\n' +
          verdict.problems.map((p) => `      ${p.headline}`).join('\n')
  }
  if (entry.expect === 'valid') {
    return verdict.kind === 'valid'
      ? undefined
      : `must be VALID and was refused:\n${verdict.problems.map((p) => `      ${p.headline}`).join('\n')}`
  }
  if (verdict.kind === 'valid') {
    return entry.expect === 'refused-citing' ? 'the removed key was ACCEPTED' : undefined
  }
  const unnamed = verdict.problems.flatMap((problem) => {
    const reason = unnamedReason(problem)
    return reason === undefined ? [] : [`      ${problem.headline} — ${reason}`]
  })
  if (unnamed.length > 0) return `refused without naming the replacement:\n${unnamed.join('\n')}`
  if (entry.row !== undefined && !citesReplacement(entry.row, output)) {
    return `refused, but the message cites none of ${backticked(entry.row.replaceWith).join(', ')}`
  }
  return undefined
}

const liveEntries = (): readonly Entry[] =>
  readdirSync(TEMPLATES, { withFileTypes: true })
    .filter((dir) => dir.isDirectory())
    .flatMap((dir) =>
      ['app.yaml']
        .map((file) => join(TEMPLATES, dir.name, file))
        .filter((path) => existsSync(path))
        .map((path): Entry => ({
          label: `${TEMPLATES_ROOT}/${dir.name}/${basename(path)}`,
          path,
          expect: 'valid',
        }))
    )
    .sort((a, b) => a.label.localeCompare(b.label))

/** The README's first ```yaml fence — the quick-start config a newcomer copies. */
export const readmeQuickStart = (markdown: string): string | undefined =>
  /```yaml\n([\s\S]*?)```/.exec(markdown)?.[1]

const uniqueByPath = (entries: readonly Entry[]): readonly Entry[] =>
  entries.filter(
    (entry, index) =>
      entries.findIndex((other) => other.path === entry.path && other.expect === entry.expect) ===
      index
  )

// ─── The check ────────────────────────────────────────────────────────────────

export const runConfigCompatibility = async (): Promise<DriftOutcome> => {
  const oldestFrozen = frozenVersions()[0]
  const guides = readGuides()
  const rows = parseGuideRows(guides, oldestFrozen)
  const sections = guides.flatMap(parseGuideSections)
  const newest = newestSection(sections)
  const frozen = frozenFiles()
  const live = liveEntries()
  const readme = readmeQuickStart(readFileSync(README, 'utf8'))

  assertFloors([
    {
      check: 'check-config-compatibility',
      name: `live template config(s) under ${TEMPLATES_ROOT}/`,
      actual: live.length,
      min: 15,
      why: 'the template catalogue holds about twenty apps; fewer means the walk lost its root',
    },
    {
      check: 'check-config-compatibility',
      name: 'frozen corpus file(s) under scripts/baselines/config-corpus/',
      actual: frozen.length,
      min: 30,
      why: 'two releases are frozen (0.30, 0.31) at ~20 configs each; fewer means the corpus was deleted',
    },
    {
      check: 'check-config-compatibility',
      name: `\`## Upgrading from\` section(s) across ${guides.length} src/docs/guides/upgrade-*.md page(s)`,
      actual: sections.length,
      min: MIN_UPGRADE_SECTIONS,
      why: 'the notes are split one page per release and only grow; fewer means the glob lost its pages or the heading grammar changed',
    },
    {
      check: 'check-config-compatibility',
      name: 'removed-key row(s) in the upgrade sections from the oldest frozen release on',
      actual: rows.length,
      min: 1,
      why: 'the window spans every upgrade since the oldest frozen corpus; zero rows means the parser read nothing',
    },
    {
      check: 'check-config-compatibility',
      name: 'newest `## Upgrading from` section of the guide inside the probed window',
      actual: newest !== undefined && inWindow(newest, oldestFrozen) ? 1 : 0,
      min: 1,
      why: 'the release being cut is always probed; a newest section outside the window means a heading or the corpus misread',
    },
  ])

  const duplicated = duplicateRows(rows)
  const unprobed = rows
    .filter((row) => probesForRow(row.removed) === undefined)
    .map((row) => row.removed)
  const waiting = [...PENDING_PROBES.keys()].filter(
    (key) => !rows.some((row) => row.removed === key)
  )
  const promoted = [...PENDING_PROBES.keys()].filter((key) => !waiting.includes(key))
  const orphaned = [...PROBES.keys()].filter((key) => !rows.some((row) => row.removed === key))
  const tampered = manifestFindings(
    [...frozen, ...frozenDeclaredFiles(CORPUS_DIR)],
    readManifest(),
    (file) => sha256(join(CORPUS_DIR, file))
  )

  const dir = mkdtempSync(join(tmpdir(), 'sovrium-config-compat-'))
  try {
    const readmeEntry: readonly Entry[] =
      readme === undefined
        ? []
        : [{ label: 'README.md quick-start', path: writeYaml(dir, readme), expect: 'valid' }]
    const controls = new Map<string, string>()
    const entries = uniqueByPath([
      ...live,
      ...readmeEntry,
      ...frozen.map((file): Entry => ({
        label: `config-corpus/${file}`,
        path: join(CORPUS_DIR, file),
        expect: 'valid-or-named',
      })),
      ...probeEntries(dir, rows, controls),
      ...pendingEntries(dir, waiting, controls),
      {
        label: 'canary (a nonsense key on a table)',
        path: writeJson(dir, 'canary', probeApp({ ...TABLE, compatCanaryKey: true })),
        expect: 'canary',
      },
    ])
    const firstPass = await Effect.runPromise(
      Effect.forEach(entries, validate, { concurrency: CONCURRENCY })
    )
    const results = await Effect.runPromise(
      rerunSignalKilled(firstPass, (first) => validate(first.entry))
    )
    const killed = firstPass.filter(signalKilled).length
    const cleared = killed - results.filter(signalKilled).length
    const broken = results.flatMap(({ entry, verdict, output }) => {
      const why = judge(entry, verdict, output)
      return why === undefined ? [] : [`  ${entry.label}\n    ${why}`]
    })
    const named = results.filter(
      (r) => r.entry.expect === 'valid-or-named' && r.verdict.kind === 'refused'
    ).length

    scopeNote(
      TAG,
      `Config Compatibility scope — ${live.length} live template config(s) + README quick-start ` +
        `${readme === undefined ? 'NOT FOUND' : 'validated'}; ${frozen.length} frozen config(s) ` +
        `(${named} refused with their replacement named); ${rows.length} removed-key row(s) ` +
        `from ${oldestFrozen === undefined ? 'every upgrade section' : `the upgrades from ${oldestFrozen} on`} ` +
        `probed through ${results.filter((r) => r.entry.expect === 'refused-citing').length} probe(s); ` +
        (waiting.length === 0
          ? ''
          : `${waiting.length} pending probe(s) awaiting their guide row, key still accepted: ` +
            `${waiting.join(', ')}; `) +
        (promoted.length === 0
          ? ''
          : `${promoted.length} pending probe(s) now matched by their guide row — move them from ` +
            `config-compatibility-probes/pending.ts into their area module: ${promoted.join(', ')}; `) +
        (killed === 0
          ? ''
          : `${killed} child(ren) killed by a signal in the parallel pass, re-run alone: ` +
            `${cleared} passed, ${killed - cleared} killed again; `) +
        'not covered: problems hidden behind validate’s first failing phase, runtime behaviour, ' +
        'configs outside this repository'
    )

    const findings = [
      ...(readme === undefined ? ['  README.md has no ```yaml quick-start fence to validate'] : []),
      ...unprobed.map(
        (row) =>
          `  guide row with no probe: ${row}\n    add it to its area module under scripts/lib/drift/config-compatibility-probes/`
      ),
      ...duplicated.map(
        (row) =>
          `  guide row listed twice in the probed window: ${row}\n    reword one so each probe key names exactly one row`
      ),
      ...orphaned.map(
        (row) =>
          `  probe with no guide row: ${row}\n    the row was reworded or removed; re-key or delete the probe`
      ),
      ...tampered.map((line) => `  ${line}`),
      ...broken,
    ]
    return findings.length === 0
      ? {
          ok: true,
          report: `Config compatibility holds — ${results.length} validate run(s), every published config valid or refused naming its replacement.`,
        }
      : {
          ok: false,
          report:
            `Config compatibility broken — ${findings.length} finding(s):\n\n${findings.join('\n')}\n\n` +
            'A published config must keep validating, or be refused with a message naming the\n' +
            'replacement (a `removed-keys.ts` entry beside the component). Never edit a frozen\n' +
            'config to make it pass. Policy: docs/architecture/decisions/039-config-stability-on-0x.md',
        }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function writeYaml(dir: string, content: string): string {
  const path = join(dir, 'readme-quick-start.yaml')
  writeFileSync(path, content)
  return path
}

// ─── Freezing a release ───────────────────────────────────────────────────────

/**
 * Freeze one release's public example configs: every template's `app.yaml`
 * with its `$ref`s resolved into one file and the files it names on disk, plus
 * the README quick-start. Read from `ref` (a tag) when given, else from the
 * working tree. Refuses a version that is already frozen — a frozen snapshot is
 * written once — and leaves nothing behind when it refuses.
 */
const freeze = async (version: string, ref: string | undefined): Promise<number> => {
  const target = join(CORPUS_DIR, version)
  if (existsSync(target)) {
    printStderr(`config-corpus/${version} is already frozen; a snapshot is written once.`)
    return 1
  }
  const source = ref === undefined ? ROOT : mkdtempSync(join(tmpdir(), 'sovrium-freeze-'))
  if (ref !== undefined) {
    const tarball = join(source, 'snapshot.tar')
    const archived = await Effect.runPromise(
      Effect.gen(function* () {
        // A tag cut before ADR-035 A4 holds the tree at `templates/`, a later one
        // at `src/templates/`. `git archive` refuses a pathspec the tag does not
        // hold, so the new spelling is tried first and the old one second.
        const archiveRoot = (root: string) =>
          spawn(['git', 'archive', '-o', tarball, ref, root, 'README.md'], {
            cwd: ROOT,
            throwOnError: false,
          })
        const first = yield* archiveRoot('src/templates')
        const archive = first.exitCode === 0 ? first : yield* archiveRoot('templates')
        if (archive.exitCode !== 0) return archive.stderr
        const untar = yield* spawn(['tar', '-xf', tarball, '-C', source], { throwOnError: false })
        return untar.exitCode === 0 ? undefined : untar.stderr
      }).pipe(
        Effect.catch((error) => Effect.succeed(String(error))),
        Effect.provide(CommandServiceLive)
      )
    )
    if (archived !== undefined) {
      printStderr(`could not read ${ref}: ${archived}`)
      return 1
    }
  }
  mkdirSync(target, { recursive: true })
  const templatesDir = [join(source, 'src', 'templates'), join(source, 'templates')].find((dir) =>
    existsSync(dir)
  )
  if (templatesDir === undefined) {
    printStderr(`no template tree under ${ref ?? 'the working tree'}`)
    return 1
  }
  const templatesLabel = relative(source, templatesDir).split(sep).join('/')
  const slugs = readdirSync(templatesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(templatesDir, d.name, 'app.yaml')))
    .map((d) => d.name)
    .sort()
  const written = await Promise.all(
    slugs.map(async (slug) => {
      const resolved = await loadSchemaFromFile(join(templatesDir, slug, 'app.yaml'))
      const header = `# Frozen ${version} snapshot of ${templatesLabel}/${slug}/app.yaml${ref === undefined ? '' : ` at ${ref}`}, $refs resolved.\n# Never edit: scripts/drift/check-config-compatibility.ts holds its digest.\n`
      await Bun.write(
        join(target, `${slug}.yaml`),
        header + Bun.YAML.stringify(resolved, null, 2) + '\n'
      )
      return { file: `${version}/${slug}.yaml`, slug, ...declaredPaths(resolved) }
    })
  )
  const beside = freezeDeclaredFiles(templatesDir, written, target, CORPUS_DIR)
  if ('refused' in beside) {
    printStderr(beside.refused)
    rmSync(target, { recursive: true, force: true })
    return 1
  }
  const quickStart = readmeQuickStart(readFileSync(join(source, 'README.md'), 'utf8'))
  const readmeFile = quickStart === undefined ? [] : [`${version}/readme-quick-start.yaml`]
  if (quickStart !== undefined) await Bun.write(join(target, 'readme-quick-start.yaml'), quickStart)
  const manifest = { ...readManifest() }
  const configs = [...written.map((entry) => entry.file), ...readmeFile]
  for (const file of [...configs, ...beside.skills, ...beside.assets])
    manifest[file] = sha256(join(CORPUS_DIR, file))
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)))
  await Bun.write(MANIFEST, JSON.stringify(sorted, null, 2) + '\n')
  if (ref !== undefined) rmSync(source, { recursive: true, force: true })
  console.log(
    `Froze ${configs.length} config(s), ${beside.skills.length} skill file(s) and ${beside.assets.length} asset file(s) into config-corpus/${version}/.`
  )
  // The new `config-corpus/<version>/` directory is a line in the generated
  // tree of `13-file-structure.md`. Regenerate it here, or the freeze commit
  // turns `File Structure Doc Drift` red (it did, for 0.35).
  const refreshed = syncTargets(expectedTexts())
  if (refreshed.length > 0)
    console.log(`Regenerated ${refreshed.join(', ')}; commit it with the freeze.`)
  return 0
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const freezeAt = argv.indexOf('--freeze')
  if (freezeAt !== -1) {
    const version = argv[freezeAt + 1]
    const refAt = argv.indexOf('--from-ref')
    if (version === undefined || !/^\d+\.\d+$/.test(version)) {
      printStderr('--freeze takes a version like 0.32')
      process.exit(2)
    }
    process.exit(await freeze(version, refAt === -1 ? undefined : argv[refAt + 1]))
  }
  const outcome = await runConfigCompatibility()
  if (outcome.ok) {
    console.log(outcome.report)
    process.exit(0)
  }
  printStderr(outcome.report)
  process.exit(1)
}
