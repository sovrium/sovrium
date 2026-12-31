/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A spec may build from a package that has its own lockfile (`desktop/`), and the CI
 * job that runs the specs must then install that package too. Nothing else says so
 * before CI runs: on a developer's machine the package is already installed.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const CI_WORKFLOW = join(REPO_ROOT, '.github', 'workflows', 'ci.yml')

interface WorkflowStep {
  readonly name?: string
  readonly run?: string
}

interface Workflow {
  readonly jobs: Readonly<Record<string, { readonly steps?: readonly WorkflowStep[] }>>
}

/**
 * The repository's nested packages (a directory with a `bun.lock` of its own)
 * that some file under `specs/` opens by path: `join(…, '<package>')`.
 */
const packagesTheSpecsOpen = (): readonly string[] => {
  const packages = Array.from(new Bun.Glob('*/bun.lock').scanSync({ cwd: REPO_ROOT }))
    .map((lockfile) => lockfile.split(/[\\/]/)[0] ?? '')
    .filter((name) => name !== '' && name !== 'node_modules')
  const sources = Array.from(new Bun.Glob('specs/**/*.ts').scanSync({ cwd: REPO_ROOT }))
    .filter((file) => !file.endsWith('.test.ts'))
    .map((file) => readFileSync(join(REPO_ROOT, file), 'utf8'))
  return packages.filter((name) => {
    const opened = new RegExp(`join\\([^)]*['"]${name}['"]`)
    return sources.some((source) => opened.test(source))
  })
}

/** A line of a step's script that installs `name` from its lockfile, unchanged. */
const installs = (step: WorkflowStep, name: string): boolean =>
  (step.run ?? '')
    .split('\n')
    .some(
      (line) =>
        /^\s*bun install\b/.test(line) &&
        line.includes('--frozen-lockfile') &&
        new RegExp(`--cwd[ =]${name}(\\s|$)`).test(line)
    )

/** The packages the `e2e` job of `workflow` runs the specs without installing first. */
const missingFrom = (workflow: Workflow, packages: readonly string[]): readonly string[] => {
  const steps = workflow.jobs['e2e']?.steps ?? []
  const sweep = steps.findIndex((step) => /playwright test\b/.test(step.run ?? ''))
  expect(sweep, 'the e2e job runs Playwright').toBeGreaterThan(0)
  return packages.filter((name) => !steps.slice(0, sweep).some((step) => installs(step, name)))
}

/** `workflow` as it would read had nobody written the steps that install `name`. */
const withoutInstallOf = (workflow: Workflow, name: string): Workflow => ({
  jobs: {
    ...workflow.jobs,
    e2e: { steps: workflow.jobs['e2e']?.steps?.filter((step) => !installs(step, name)) },
  },
})

describe('the CI job that runs the specs', () => {
  // Read here and not guarded: a moved or renamed workflow must fail, never skip.
  const workflow = Bun.YAML.parse(readFileSync(CI_WORKFLOW, 'utf8')) as Workflow

  test('installs every package the specs build from, before it runs them', () => {
    const packages = packagesTheSpecsOpen()
    // The positive control: the desktop harness is one, or the search is broken.
    expect(packages).toContain('desktop')

    expect(
      missingFrom(workflow, packages),
      'add `bun install --frozen-lockfile --cwd <package>` to the e2e job, before the sweep'
    ).toEqual([])
  })

  test('is refused once the install step of the desktop package is gone', () => {
    expect(missingFrom(withoutInstallOf(workflow, 'desktop'), ['desktop'])).toEqual(['desktop'])
  })
})
