/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  REQUIRED_CHECKS,
  WORKFLOW_DIR,
  requiredCheckFindings,
  workflowFiles,
} from './check-workflow-lint'

const REPO_ROOT = join(import.meta.dir, '..', '..')

describe('workflowFiles', () => {
  test('keeps .yml and .yaml, sorted, repository-relative', () => {
    expect(workflowFiles('.github/workflows', ['ci.yml', 'README.md', 'a.yaml'])).toEqual([
      '.github/workflows/a.yaml',
      '.github/workflows/ci.yml',
    ])
  })

  test('an empty listing yields nothing (the caller treats that as a failure)', () => {
    expect(workflowFiles('.github/workflows', ['notes.txt'])).toEqual([])
  })
})

const workflow = (condition: (check: string) => string) => ({
  file: '.github/workflows/x.yml',
  text: `jobs:\n${REQUIRED_CHECKS.map(
    (check, i) => `  j${i}:\n    name: ${check}\n${condition(check)}    runs-on: x\n`
  ).join('')}`,
})

describe('requiredCheckFindings', () => {
  test('accepts no condition, always() and the pull-request condition', () => {
    for (const line of [
      '',
      '    if: always()\n',
      '    if: ${{ always() }}\n',
      "    if: github.event_name == 'pull_request'\n",
    ]) {
      expect(requiredCheckFindings([workflow(() => line)])).toEqual([])
    }
  })

  test('refuses any other condition: a skipped job counts as passed', () => {
    for (const line of [
      "    if: vars.SOME_SWITCH == 'true'\n",
      "    if: github.event_name == 'pull_request' && !github.event.pull_request.draft\n",
      "    if: needs.plan.outputs.e2e == 'true'\n",
      '    if: ${{ !cancelled() }}\n',
      '    if: false\n',
    ]) {
      const findings = requiredCheckFindings([
        workflow((check) => (check === 'Secret Scan' ? line : '')),
      ])
      expect(findings).toHaveLength(1)
      expect(findings[0]).toContain('"Secret Scan"')
    }
  })

  test('refuses a check no job reports, and one two jobs report', () => {
    const all = workflow(() => '')
    const renamed = { ...all, text: all.text.replace('CI Result', 'CI Verdict') }
    expect(requiredCheckFindings([renamed])[0]).toContain('0 jobs report')
    expect(requiredCheckFindings([all, all])).toHaveLength(REQUIRED_CHECKS.length)
  })
})

describe('the definition', () => {
  test('reads the GitHub workflows, with no actionlint configuration beside them', () => {
    expect(existsSync(join(REPO_ROOT, WORKFLOW_DIR, 'ci.yml'))).toBe(true)
    // A config is where a self-hosted runner label would be declared.
    expect(existsSync(join(REPO_ROOT, '.github/actionlint.yaml'))).toBe(false)
  })

  test('package.json and the quality step both reach this script', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    expect(pkg.scripts['lint:workflows']).toBe('bun run scripts/quality/check-workflow-lint.ts')
    const quality = readFileSync(join(import.meta.dir, 'check-quality.ts'), 'utf8')
    expect(quality).toContain("runCheck('Workflow Lint', ['bun', 'run', 'lint:workflows']")
    expect(quality).not.toMatch(/\['actionlint'\]/)
  })
})
