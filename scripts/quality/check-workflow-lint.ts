/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Workflow Lint, defined once: `actionlint` over the workflow files, and the
 * condition of every required check.
 *
 * `bun run lint:workflows`, `bun run quality` (Workflow Lint,
 * `--skip-workflows`) and CI's `Static Gates` job all reach this script.
 *
 * ## Required checks
 *
 * GitHub reads a job skipped by `if:` as a PASSED required check, and a check
 * nobody reports as pending for ever. So a job of {@link REQUIRED_CHECKS} may
 * carry no `if:`, `always()`, or exactly the pull-request condition, and each
 * must exist. The list is the one in the rulesets of `main`
 * (`docs/infrastructure/release/release-script.md`, "Rulesets"): change both together.
 *
 * ## actionlint
 *
 * It runs with no configuration file: every job runs on a machine GitHub hosts,
 * so an unknown runner label is a finding. `.github/workflows/` must hold a
 * workflow: a directory that moved would otherwise lint nothing and pass. A
 * missing `actionlint` binary is a named failure rather than a bare exit 127.
 *
 * Usage: `bun run scripts/quality/check-workflow-lint.ts`
 * Exit codes: 0 clean, 1 findings or a broken precondition.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'

/** The workflow directory this gate lints, relative to the repository root. */
export const WORKFLOW_DIR = '.github/workflows'

/** The names of the checks the rulesets of `main` require. */
export const REQUIRED_CHECKS: readonly string[] = [
  'CI Result',
  'Ready Issue',
  'Protected Paths',
  'Secret Scan',
  'Public Content',
]

/** The conditions a required check's job may carry, spaces aside. */
const SAFE_CONDITIONS: ReadonlySet<string> = new Set([
  'always()',
  "github.event_name=='pull_request'",
])

const REPO_ROOT = join(import.meta.dir, '..', '..')

/** Generous: a clean run takes about a second. */
const ACTIONLINT_TIMEOUT_MS = 120_000

/** The workflow files of one directory, repository-relative and sorted. Pure over the listing. */
export const workflowFiles = (dir: string, entries: readonly string[]): readonly string[] =>
  entries
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .toSorted()
    .map((name) => `${dir}/${name}`)

interface Job {
  readonly name?: unknown
  readonly if?: unknown
}

/** Why the required checks cannot be trusted, one line each. Pure over the files' text. */
export const requiredCheckFindings = (
  workflows: readonly { readonly file: string; readonly text: string }[]
): readonly string[] => {
  const jobs = workflows.flatMap(({ file, text }) => {
    const parsed = Bun.YAML.parse(text) as { readonly jobs?: Readonly<Record<string, Job>> } | null
    return Object.entries(parsed?.jobs ?? {}).map(([id, job]) => ({ file, id, job }))
  })
  return REQUIRED_CHECKS.flatMap((check) => {
    const reporting = jobs.filter(({ id, job }) => (job.name ?? id) === check)
    if (reporting.length !== 1) {
      return [`${reporting.length} jobs report the required check "${check}", instead of one`]
    }
    return reporting.flatMap(({ file, id, job }) => {
      if (job.if === undefined) return []
      const condition = String(job.if)
        .replace(/^\s*\$\{\{|\}\}\s*$/g, '')
        .replace(/\s+/g, '')
      return SAFE_CONDITIONS.has(condition)
        ? []
        : [
            `${file}: job \`${id}\` reports the required check "${check}" and has \`if: ${String(job.if)}\`. ` +
              'GitHub counts a skipped job as passed',
          ]
    })
  })
}

const listWorkflows = (): readonly string[] => {
  const absolute = join(REPO_ROOT, WORKFLOW_DIR)
  return existsSync(absolute) ? workflowFiles(WORKFLOW_DIR, readdirSync(absolute)) : []
}

const program = Effect.gen(function* () {
  if (Bun.which('actionlint') === null) {
    printStderr(
      'Workflow Lint: `actionlint` is not on PATH. It is a system binary, not an npm ' +
        'dependency: `brew install actionlint` locally; CI installs it in the `static` job.'
    )
    return 1
  }
  const files = listWorkflows()
  if (files.length === 0) {
    printStderr(
      `Workflow Lint: ${WORKFLOW_DIR}/ holds no *.yml workflow — the gate would lint nothing. ` +
        'Fix WORKFLOW_DIR in scripts/quality/check-workflow-lint.ts if the directory moved.'
    )
    return 1
  }
  const result = yield* spawn(['actionlint', ...files], {
    cwd: REPO_ROOT,
    timeout: ACTIONLINT_TIMEOUT_MS,
    throwOnError: false,
    inherit: true,
  })
  console.log(
    `Workflow Lint: ${WORKFLOW_DIR}/ — ${files.length} workflow(s), ` +
      (result.exitCode === 0 ? 'clean' : `actionlint exited ${result.exitCode}`)
  )
  const findings = requiredCheckFindings(
    files.map((file) => ({ file, text: readFileSync(join(REPO_ROOT, file), 'utf8') }))
  )
  findings.forEach((finding) => printStderr(`Workflow Lint: ${finding}.`))
  return result.exitCode === 0 && findings.length === 0 ? 0 : 1
})

if (import.meta.main) {
  process.exit(await Effect.runPromise(program.pipe(Effect.provide(CommandServiceLive))))
}
