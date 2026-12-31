#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Figma Plugin Drift — the Sovrium Figma plugin (`figma-plugin/`) still compiles
 * against the two things it is built from: the CLI's page-document contract,
 * which it imports from `src/domain/`, and the Plugin API typings it pins.
 *
 * The repository's own `bun check` never reads `figma-plugin/`, on purpose: the
 * typings declare a global `figma` (and their own `console`, `setTimeout` and
 * `fetch`), which would type-check every `src/` file as if it ran in Figma's
 * sandbox. So the plugin has three programs of its own (sandbox, UI iframe,
 * tests), and without this check a contract change in `src/` could break the
 * plugin while every gate in `bun run quality` stayed green. CI runs the same
 * three programs in its typecheck job (`bun run typecheck:figma-plugin`); this
 * is the local and per-merge half.
 *
 *   (1) PROGRAMS — each of the three `bun check -p` runs exits 0 AND prints its
 *                  `No type errors in N files` summary with N above a floor, so
 *                  a program that resolved nothing cannot pass by checking
 *                  nothing.
 *   (2) PIN      — the `@figma/plugin-typings` devDependency names a version
 *                  that has a pinned fixture folder,
 *                  `scripts/baselines/design-system-adapters/figma-plugin/<v>/`.
 *                  A typings bump without a re-pinned fixture is a plugin built
 *                  against facts nobody recorded.
 *
 * Fails CLOSED when `figma-plugin/manifest.json` is missing: its absence is a
 * deletion.
 *
 * Skip flag: `--skip-figma-plugin-drift`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Effect } from 'effect'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import type { DriftOutcome } from '../lib/drift-types'

const ROOT = join(import.meta.dir, '..', '..')

/** The plugin's three programs, repo-relative. */
export const FIGMA_PLUGIN_PROJECTS: readonly string[] = [
  'figma-plugin/tsconfig.json',
  'figma-plugin/tsconfig.ui.json',
  'figma-plugin/tsconfig.test.json',
]

/** The typings package the plugin pins. */
export const TYPINGS_PACKAGE = '@figma/plugin-typings'

/** Where the typings' pinned fixtures live, one folder per version. */
export const FIXTURES_DIR = 'scripts/baselines/design-system-adapters/figma-plugin'

/** Fewer files than this means a program that resolved almost nothing. */
export const FILE_FLOOR = 10

const CHECK_TIMEOUT_MS = 120_000

/** One program's check, as run. */
export interface ProgramRun {
  readonly project: string
  readonly exitCode: number
  readonly output: string
}

/** The file count of a clean `bun check` summary, or `undefined` when there is none. */
export const cleanFileCount = (output: string): number | undefined => {
  const match = /No type errors in ([\d,]+) files?/.exec(output)
  return match?.[1] === undefined ? undefined : Number(match[1].replaceAll(',', ''))
}

/** The verdict, from what was run and read. */
export const evaluateFigmaPluginDrift = (input: {
  readonly manifestPresent: boolean
  readonly runs: readonly ProgramRun[]
  readonly pin: string | undefined
  readonly fixtureVersions: readonly string[]
}): DriftOutcome => {
  if (!input.manifestPresent) {
    return {
      ok: false,
      report:
        'Figma Plugin Drift: figma-plugin/manifest.json is missing. The package and this check landed together; restore it or retire both.',
    }
  }
  const programs = input.runs.flatMap((run) => {
    const count = cleanFileCount(run.output)
    if (run.exitCode === 0 && count !== undefined && count >= FILE_FLOOR) return []
    const why =
      run.exitCode !== 0 || count === undefined
        ? `does not type-check (exit ${run.exitCode}):\n${run.output.trim()}`
        : `checked ${count} file(s), below the floor of ${FILE_FLOOR}: the program resolved almost nothing.`
    return [`  (1) PROGRAMS: ${run.project} ${why}`]
  })
  const pin =
    input.pin === undefined
      ? [`  (2) PIN: the root package.json has no ${TYPINGS_PACKAGE} devDependency.`]
      : input.fixtureVersions.includes(input.pin)
        ? []
        : [
            `  (2) PIN: ${TYPINGS_PACKAGE} is ${input.pin}, but ${FIXTURES_DIR}/ pins only ${input.fixtureVersions.join(', ') || 'nothing'}. Re-pin the fixture as its manifest's \`repull\` says, in the same change-set.`,
          ]
  const findings = [...programs, ...pin]
  return findings.length === 0
    ? {
        ok: true,
        report: `Figma Plugin Drift: ${input.runs.length} program(s) type-check against the contract and ${TYPINGS_PACKAGE} ${input.pin ?? ''}, which has a pinned fixture.`,
      }
    : { ok: false, report: ['Figma Plugin Drift:', ...findings].join('\n') }
}

const runProgram = (project: string): Effect.Effect<ProgramRun, never, never> =>
  spawn(['bun', 'check', '-p', project, '--no-pretty'], {
    cwd: ROOT,
    timeout: CHECK_TIMEOUT_MS,
    throwOnError: false,
  }).pipe(
    Effect.map((result) => ({
      project,
      exitCode: result.exitCode,
      output: `${result.stdout}\n${result.stderr}`,
    })),
    // A check that could not run is reported as a failing program, never a pass.
    Effect.catchCause((cause) =>
      Effect.succeed({ project, exitCode: 1, output: `bun check could not run: ${String(cause)}` })
    ),
    Effect.provide(CommandServiceLive)
  )

export const runFigmaPluginDrift = async (root: string = ROOT): Promise<DriftOutcome> => {
  const manifestPresent = existsSync(join(root, 'figma-plugin', 'manifest.json'))
  const runs = manifestPresent
    ? await Effect.runPromise(Effect.forEach(FIGMA_PLUGIN_PROJECTS, runProgram))
    : []
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    readonly devDependencies?: Readonly<Record<string, string>>
  }
  const fixtures = join(root, FIXTURES_DIR)
  return evaluateFigmaPluginDrift({
    manifestPresent,
    runs,
    pin: pkg.devDependencies?.[TYPINGS_PACKAGE],
    fixtureVersions: existsSync(fixtures) ? readdirSync(fixtures) : [],
  })
}

if (import.meta.main) {
  const outcome = await runFigmaPluginDrift()
  console.log(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
