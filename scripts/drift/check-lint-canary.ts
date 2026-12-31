#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Lint Canary` — proves each pass of the Lint gate (ADR-159) still reports
 * what it owns.
 *
 *   bun run scripts/drift/check-lint-canary.ts
 *
 * The Lint gate is two linters judged as one (`scripts/quality/check-lint.ts`):
 * `bun lint` for every rule it can run, and a narrow ESLint pass for the three
 * typed `functional/*` rules it cannot. A clean tree reads the same as a pass
 * that silently stopped running a rule, so this check SEEDS violations and
 * fails when the linter that owns a rule stops reporting it. ENFORCING, no
 * baseline: every probe is an input this file writes, never a standing finding.
 *
 * 1. `bun lint`, through the gate's own command line, on a seeded input read
 *    from stdin under a `src/domain/` path: native core rules (`no-var`,
 *    `no-restricted-imports`), a native plugin rule (`import/order`), JavaScript
 *    plugin rules (`functional/no-let`, `unicorn/no-null`,
 *    `boundaries/dependencies`) and custom `sovrium/*` rules
 *    (`no-vendor-import`, `no-desktop-import`, `prefer-kernel-parse`). It must
 *    report each, and none of the three typed rules (they are off there by name).
 *    `unicorn/no-null` must report the seed's `null` value and not its `null`
 *    type (the value-position wrapper in `eslint/unicorn.config.ts`). A clean
 *    input under the same path must report nothing.
 * 2. The narrow pass's config (`eslint/functional-typed.config.ts`), in
 *    process, on a seeded input that breaks all three typed rules: it must
 *    report each, and nothing else. A clean input must report nothing. The
 *    input is type-checked by a one-file program built here: through ESLint's
 *    `--stdin` the typed rules see the file ON DISK and report nothing, so
 *    stdin cannot prove them.
 * 3. Scope: one tracked file per top-level directory outside the narrow
 *    pass's targets (`TYPED_FUNCTIONAL_TARGETS`) must resolve all three typed
 *    rules to off, and a `src/domain/` file must resolve all three to on. A
 *    block that turns one on elsewhere would be a rule the narrow pass never
 *    lints and `bun lint` has off: enforcement lost in silence.
 *
 * Not covered: rules outside the sample. `bun lint` refuses a rule it cannot
 * run with exit 2 rather than skipping it, and the gate fails on that exit, so
 * an unsampled rule cannot go quiet the way the three typed ones would.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { ESLint } from 'eslint'
import ts from 'typescript'
import {
  TYPED_FUNCTIONAL_RULES,
  TYPED_FUNCTIONAL_TARGETS,
} from '../../eslint/functional-typed-rules'
import { type Canary, canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { TYPED_PASS_CONFIG, bunLintArgv, readReport } from '../lib/lint-passes'
import type { DriftOutcome } from '../lib/drift-types'
import type { LintMessage } from '../lib/lint-passes'

const CHECK = 'Lint Canary'
const REPO_ROOT = join(import.meta.dir, '..', '..')

/** Where the seeds pretend to live: a domain path, where every sampled rule binds. */
const SEED_PATH = 'src/domain/kernel/format/lint-canary.ts'

/** A `src/domain/` file the typed rules must bind. */
const DOMAIN_SAMPLE = 'src/domain/kernel/format/answer-window.ts'

/** The rules the `bun lint` seed must trip, one or more per family. */
export const BUN_SEEDED_RULES = [
  'no-var',
  'no-restricted-imports',
  'import/order',
  'functional/no-let',
  'unicorn/no-null',
  'boundaries/dependencies',
  'sovrium/no-vendor-import',
  'sovrium/no-desktop-import',
  'sovrium/prefer-kernel-parse',
] as const

export const BUN_SEED = `import { Layer } from '@/infrastructure/database'
import { Schema } from '../../../vendor/effect/packages/effect/src/index'
import { tell } from '../../../../desktop/src/tell'
import { z } from 'zod'

var counter = 1
let total = 2
export const empty = null
export type Maybe = string | null
export const parsed = (raw: string): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}
export const all = [counter, total, Layer, Schema, tell, z]
`

/** Breaks all three typed rules: a mutable parameter, a mutation, a non-void statement. */
export const TYPED_SEED = `export const bump = (box: { count: number }): number => {
  box.count = box.count + 1
  Math.max(box.count, 0)
  return box.count
}
`

export const CLEAN_SEED = `export const bump = (box: Readonly<{ count: number }>): number => box.count + 1
`

/** What one probe saw: the rule ids reported, and a crash or parse failure if any. */
export interface ProbeRun {
  readonly rules: readonly string[]
  readonly fatal?: string
}

const rulesOf = (messages: readonly LintMessage[]): ProbeRun => {
  const fatal = messages.find((message) => message.ruleId === null)
  return {
    rules: messages.flatMap((message) => (message.ruleId === null ? [] : [message.ruleId])),
    ...(fatal === undefined ? {} : { fatal: fatal.message }),
  }
}

/** One argv word quoted for `/bin/sh`. Pure. */
export const shellQuote = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`

/**
 * `bun lint`, through the gate's own argv, on `code` as stdin. The seed goes
 * through a temporary file and a shell redirect: the command service takes no
 * stdin, and the seed must be linted under a `src/` path no file holds.
 */
const bunProbe = (code: string) =>
  Effect.gen(function* () {
    const directory = mkdtempSync(join(tmpdir(), 'sovrium-lint-canary-'))
    const seed = join(directory, 'seed.ts')
    writeFileSync(seed, code)
    const argv = [
      ...bunLintArgv({ fix: false, cache: false, paths: ['--stdin'] }),
      '--stdin-filename',
      SEED_PATH,
    ]
    const command = `${argv.map(shellQuote).join(' ')} < ${shellQuote(seed)}`
    const run = yield* spawn(['/bin/sh', '-c', command], {
      cwd: REPO_ROOT,
      timeout: 5 * 60_000,
      throwOnError: false,
    }).pipe(Effect.ensuring(Effect.sync(() => rmSync(directory, { recursive: true, force: true }))))
    const report = readReport('bun lint', run)
    if (typeof report === 'string') return { rules: [], fatal: report } satisfies ProbeRun
    return rulesOf(report.flatMap((file) => file.messages))
  }).pipe(Effect.provide(CommandServiceLive))

/** A one-file TypeScript program that serves `code` at `absolutePath`. */
const oneFileProgram = (absolutePath: string, code: string): ts.Program => {
  const options: ts.CompilerOptions = {
    strict: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    noEmit: true,
    lib: ['lib.esnext.d.ts'],
    types: [],
  }
  const base = ts.createCompilerHost(options)
  // TypeScript hands the host forward-slash names on every platform.
  const isSeed = (fileName: string): boolean => fileName.replaceAll('\\', '/') === absolutePath
  const host: ts.CompilerHost = {
    ...base,
    getSourceFile: (fileName, version, ...rest) =>
      isSeed(fileName)
        ? ts.createSourceFile(fileName, code, version, true)
        : base.getSourceFile(fileName, version, ...rest),
    fileExists: (fileName) => isSeed(fileName) || base.fileExists(fileName),
    readFile: (fileName) => (isSeed(fileName) ? code : base.readFile(fileName)),
  }
  return ts.createProgram({ rootNames: [absolutePath], options, host })
}

/** The narrow pass's real config, with only the program swapped for a one-file one. */
const typedProbe = async (code: string): Promise<ProbeRun> => {
  const absolutePath = join(REPO_ROOT, SEED_PATH).replaceAll('\\', '/')
  const eslint = new ESLint({
    cwd: REPO_ROOT,
    overrideConfigFile: TYPED_PASS_CONFIG,
    overrideConfig: [
      {
        files: [SEED_PATH],
        languageOptions: {
          parserOptions: {
            project: false,
            projectService: false,
            programs: [oneFileProgram(absolutePath, code)],
            // `CI=true` would otherwise read the AST off disk (single-run inference).
            disallowAutomaticSingleRunInference: true,
          },
        },
      },
    ],
  })
  const results = await eslint.lintText(code, { filePath: absolutePath })
  return rulesOf(results.flatMap((result) => result.messages))
}

const isOn = (entry: unknown): boolean => {
  const level = Array.isArray(entry) ? entry[0] : entry
  return level !== undefined && level !== 0 && level !== 'off'
}

/** Which of the typed rules the narrow config turns on for one path. */
const typedRulesOn = async (eslint: ESLint, path: string): Promise<readonly string[]> => {
  const config = (await eslint.calculateConfigForFile(path)) as
    { readonly rules?: Readonly<Record<string, unknown>> } | undefined
  return TYPED_FUNCTIONAL_RULES.filter((rule) => isOn(config?.rules?.[rule]))
}

const isTarget = (path: string): boolean =>
  TYPED_FUNCTIONAL_TARGETS.some((target) =>
    target.startsWith('*')
      ? !path.includes('/') && path.endsWith(target.slice(1))
      : path.startsWith(`${target}/`)
  )

/** One tracked TypeScript file per top-level directory outside the targets. Pure. */
export const scopeSamples = (tracked: readonly string[]): readonly string[] => {
  const byDirectory = new Map<string, string>()
  for (const path of tracked) {
    const [top] = path.split('/')
    if (top === undefined || !path.includes('/') || isTarget(path) || byDirectory.has(top)) continue
    byDirectory.set(top, path)
  }
  return [...byDirectory.values()].toSorted()
}

const trackedTypeScript = spawn(['git', 'ls-files', '--', '*.ts', '*.tsx'], {
  cwd: REPO_ROOT,
  timeout: 60_000,
}).pipe(
  Effect.map((run) => run.stdout.split('\n').filter((line) => line.length > 0)),
  Effect.provide(CommandServiceLive)
)

const missing = (run: ProbeRun, expected: readonly string[]): readonly string[] =>
  expected.filter((rule) => !run.rules.includes(rule))

export const runLintCanary = async (): Promise<DriftOutcome> => {
  const [bunDirty, bunClean, typedDirty, typedClean] = [
    await Effect.runPromise(bunProbe(BUN_SEED)),
    await Effect.runPromise(bunProbe(CLEAN_SEED)),
    await typedProbe(TYPED_SEED),
    await typedProbe(CLEAN_SEED),
  ]
  const scopeEslint = new ESLint({ cwd: REPO_ROOT, overrideConfigFile: TYPED_PASS_CONFIG })
  const samples = scopeSamples(await Effect.runPromise(trackedTypeScript))
  const leaks = (
    await Promise.all(
      samples.map(async (path) => ({ path, on: await typedRulesOn(scopeEslint, path) }))
    )
  ).filter((sample) => sample.on.length > 0)
  const domainOn = await typedRulesOn(scopeEslint, DOMAIN_SAMPLE)

  assertFloors([
    {
      check: CHECK,
      name: 'top-level director(ies) sampled outside the typed targets',
      actual: samples.length,
      min: 4,
      why: '`git ls-files` named almost nothing, so the scope probe read no tree.',
    },
  ])

  const typedSet = new Set<string>(TYPED_FUNCTIONAL_RULES)
  const cases: readonly Canary<() => boolean>[] = [
    {
      name: 'bun lint reports every seeded rule family',
      input: () => bunDirty.fatal === undefined && missing(bunDirty, BUN_SEEDED_RULES).length === 0,
      expect: 'flag',
      why: `bun lint stopped reporting ${missing(bunDirty, BUN_SEEDED_RULES).join(', ') || bunDirty.fatal}: a native, JavaScript-plugin or sovrium rule no longer runs.`,
    },
    {
      name: 'unicorn/no-null reports the value, not the type',
      input: () => bunDirty.rules.filter((rule) => rule === 'unicorn/no-null').length !== 1,
      expect: 'silent',
      why: 'the seed holds one `null` value and one `null` type: the wrapper in eslint/unicorn.config.ts no longer drops the type-position listener (or the value one), so the rule is not the one the tree was cleaned against.',
    },
    {
      name: 'bun lint leaves the typed rules to the narrow pass',
      input: () => bunDirty.rules.some((rule) => typedSet.has(rule)),
      expect: 'silent',
      why: 'bun lint reported a typed functional rule the gate turns off there: the two passes no longer split the rules.',
    },
    {
      name: 'bun lint is silent on a clean input',
      input: () => bunClean.rules.length > 0 || bunClean.fatal !== undefined,
      expect: 'silent',
      why: `bun lint reported ${bunClean.rules.join(', ') || bunClean.fatal} on a clean input: the probe no longer tells a finding from noise.`,
    },
    {
      name: 'the narrow pass reports all three typed rules',
      input: () =>
        typedDirty.fatal === undefined && missing(typedDirty, TYPED_FUNCTIONAL_RULES).length === 0,
      expect: 'flag',
      why: `the narrow pass stopped reporting ${missing(typedDirty, TYPED_FUNCTIONAL_RULES).join(', ') || typedDirty.fatal}: a typed functional rule is enforced by nothing.`,
    },
    {
      name: 'the narrow pass reports only the typed rules',
      input: () => typedDirty.rules.some((rule) => !typedSet.has(rule)),
      expect: 'silent',
      why: 'eslint/functional-typed.config.ts ran a rule bun lint owns: it no longer derives a narrow pass.',
    },
    {
      name: 'the narrow pass is silent on a clean input',
      input: () => typedClean.rules.length > 0 || typedClean.fatal !== undefined,
      expect: 'silent',
      why: `the narrow pass reported ${typedClean.rules.join(', ') || typedClean.fatal} on a clean input.`,
    },
    {
      name: 'the typed rules bind a domain file',
      input: () => domainOn.length === TYPED_FUNCTIONAL_RULES.length,
      expect: 'flag',
      why: `${DOMAIN_SAMPLE} resolves only ${domainOn.join(', ') || 'none'} of the typed rules: the scope probe reads a config that binds nothing.`,
    },
    {
      name: 'no typed rule is on outside the narrow pass targets',
      input: () => leaks.length > 0,
      expect: 'silent',
      why: `${leaks.map((leak) => `${leak.path} (${leak.on.join(', ')})`).join('; ')}: a block turns a typed rule on where the narrow pass never lints (${TYPED_FUNCTIONAL_TARGETS.join(', ')}), and bun lint has it off.`,
    },
  ]
  runCanaries(CHECK, cases, (probe) => probe())

  censusLine(CHECK, [
    `bun lint: ${BUN_SEEDED_RULES.length} seeded rule(s) reported`,
    `narrow pass: ${TYPED_FUNCTIONAL_RULES.length} typed rule(s) reported`,
    `scope: ${samples.length} director(ies) outside ${TYPED_FUNCTIONAL_TARGETS.join(', ')} hold none on`,
    canaryCensus(cases),
    'not covered: rules outside the sample (bun lint exits 2 on a rule it cannot run)',
  ])
  return { ok: true, report: `${CHECK}: both passes report what they own.` }
}

if (import.meta.main) {
  const outcome = await runLintCanary()
  console.log(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
