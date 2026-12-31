/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import { loadForms, loadTaxonomy, type IssueForm } from '../lib/issue-taxonomy'
import {
  dropdownOptionFindings,
  domainCanaries,
  domainSetFindings,
  formFindings,
  publicProseFindings,
  rendererFindings,
  reportUrlFindings,
  runIssueTaxonomyDrift,
  workflowFindings,
} from './check-issue-taxonomy'

const taxonomy = loadTaxonomy()
const forms = loadForms()

describe('Issue Taxonomy Drift', () => {
  test('the repository is clean', async () => {
    const outcome = await runIssueTaxonomyDrift()
    expect(outcome.report).toContain('agree with labels.yml')
    expect(outcome.ok).toBe(true)
  })

  test('every canary holds', () => {
    for (const canary of domainCanaries(taxonomy)) {
      const flagged = domainSetFindings(canary.input.taxonomy, canary.input.specDirs).length > 0
      expect(flagged).toBe(canary.expect === 'flag')
    }
  })

  test('a stale exclusion and an extra that became a directory are findings', () => {
    const dirs = ['tables', 'cli']
    const findings = domainSetFindings(taxonomy, [...dirs, 'docs']).join('\n')
    expect(findings).toContain('excluded "fixtures" is not a specs/ directory')
    expect(findings).toContain('extra "docs" is a specs/ directory')
  })

  test('a form whose domain dropdown drifted is a finding', () => {
    const bug = forms.bug
    const drifted: IssueForm = {
      ...bug,
      fields: bug.fields.map((f) =>
        f.id === 'domain' ? { ...f, options: f.options.slice(1) } : f
      ),
    }
    expect(formFindings(taxonomy, { ...forms, bug: drifted }).join('\n')).toContain(
      'domain options vs domain'
    )
  })

  test('a form missing the Agent brief tail is a finding', () => {
    const task: IssueForm = {
      ...forms.task,
      fields: forms.task.fields.filter((f) => f.id !== 'verification'),
    }
    expect(formFindings(taxonomy, { ...forms, task }).join('\n')).toContain(
      'does not end with the shared tail'
    )
  })

  test('the workflow lists and headings are held', () => {
    expect(workflowFindings(taxonomy, forms, "  DOMAIN_VALUES: 'tables'\n").join('\n')).toContain(
      'BUG_KIND_VALUES'
    )
  })

  test('the shape headings are held to the one form each identifies', () => {
    const real = readFileSync(join(REPO_ROOT, '.github/workflows/issue-triage.yml'), 'utf-8')
    expect(workflowFindings(taxonomy, forms, real)).toEqual([])
    const renamed = real.replace(
      "TASK_HEADING: 'Definition of done'",
      "TASK_HEADING: 'Definition of finished'"
    )
    expect(workflowFindings(taxonomy, forms, renamed).join('\n')).toContain(
      'TASK_HEADING "Definition of finished" is not .github/ISSUE_TEMPLATE/task.yml\'s'
    )
    const shared = real.replace(
      "RECIPE_HEADING: 'Primitives it assembles'",
      "RECIPE_HEADING: 'Problem'"
    )
    expect(workflowFindings(taxonomy, forms, shared).join('\n')).toContain('does not identify')
    const unpaired = real.replace('shape_kind="feature:recipe"', 'shape_kind="feature:other"')
    expect(workflowFindings(taxonomy, forms, unpaired).join('\n')).toContain(
      'RECIPE_HEADING is not paired with feature:recipe'
    )
    const untyped: IssueForm = { ...forms.task, type: 'Feature' }
    expect(workflowFindings(taxonomy, { ...forms, task: untyped }, real).join('\n')).toContain(
      'the workflow derives "Task"'
    )
  })

  test('file-issue must read the shared module', () => {
    expect(rendererFindings(forms, "import x from './labels.yml'")).toHaveLength(2)
  })

  test('internal references in mirrored files are findings', () => {
    expect(publicProseFindings({ 'a.yml': 'see DEC-123' })).toEqual(['a.yml:1: internal reference'])
  })

  test("the report-URL builder must export every form's ids", () => {
    const record = Object.fromEntries(
      Object.values(forms).map((form) => [form.file.split('/').pop(), form.fields.map((f) => f.id)])
    )
    expect(reportUrlFindings('src/x.ts', record, forms)).toEqual([])
    expect(reportUrlFindings('src/x.ts', undefined, forms)[0]).toContain(
      'exports no ISSUE_FORM_FIELD_IDS'
    )
    const drifted = { ...record, 'bug.yml': record['bug.yml']?.slice(1), 'extra.yml': [] }
    const findings = reportUrlFindings('src/x.ts', drifted, forms).join('\n')
    expect(findings).toContain("['bug.yml'] vs bug.yml: missing version")
    expect(findings).toContain('"extra.yml", which is not an issue form')
    const { 'task.yml': _task, ...withoutTask } = record
    expect(reportUrlFindings('src/x.ts', withoutTask, forms).join('\n')).toContain(
      "['task.yml'] is not a list"
    )
  })

  test("the report-URL builder's dropdown options must equal the forms', exactly", () => {
    const options = Object.fromEntries(
      Object.values(forms).flatMap((form) =>
        form.fields
          .filter((f) => f.kind === 'dropdown' && f.id !== 'domain' && f.id !== 'bug-kind')
          .map((f) => [f.id, f.options] as const)
      )
    )
    expect(Object.keys(options)).toContain('install-channel')
    expect(dropdownOptionFindings('src/x.ts', options, forms)).toEqual([])
    expect(dropdownOptionFindings('src/x.ts', undefined, forms)[0]).toContain(
      'exports no ISSUE_FORM_DROPDOWN_OPTIONS'
    )
    const channels = options['install-channel'] ?? []
    const withoutScoop = { ...options, 'install-channel': channels.filter((o) => o !== 'Scoop') }
    expect(dropdownOptionFindings('src/x.ts', withoutScoop, forms).join('\n')).toContain(
      "['install-channel'] vs .github/ISSUE_TEMPLATE/bug.yml: missing Scoop"
    )
    const reordered = { ...options, 'install-channel': [...channels].reverse() }
    expect(dropdownOptionFindings('src/x.ts', reordered, forms).join('\n')).toContain(
      'same options, different order'
    )
    const { database: _database, ...withoutDatabase } = options
    expect(
      dropdownOptionFindings('src/x.ts', { ...withoutDatabase, colour: ['red'] }, forms).join('\n')
    ).toMatch(/no option list for .*"database"[\s\S]*names "colour"/)
  })

  describe('on a scratch tree', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-issue-taxonomy-'))
    afterAll(() => rmSync(root, { recursive: true, force: true }))
    cpSync(join(REPO_ROOT, '.github'), join(root, '.github'), { recursive: true })
    mkdirSync(join(root, 'scripts', 'dev'), { recursive: true })
    cpSync(join(REPO_ROOT, 'scripts/dev/file-issue.ts'), join(root, 'scripts/dev/file-issue.ts'))
    mkdirSync(join(root, 'src'), { recursive: true })

    test('an empty specs/ walk throws instead of reading clean', async () => {
      mkdirSync(join(root, 'specs'), { recursive: true })
      await expect(runIssueTaxonomyDrift(root)).rejects.toThrow('below the floor')
    })

    test('a builder exporting the wrong ids fails', async () => {
      for (const dir of [
        ...Object.keys(taxonomy.axes['domain']!.values),
        ...Object.keys(taxonomy.axes['domain']!.excluded),
      ]) {
        if (dir in taxonomy.axes['domain']!.extras) continue
        mkdirSync(join(root, 'specs', dir), { recursive: true })
      }
      writeFileSync(
        join(root, 'src', 'issue-report-url.ts'),
        "export const ISSUE_FORM_FIELD_IDS = { 'bug.yml': ['version'] }\n"
      )
      const outcome = await runIssueTaxonomyDrift(root)
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain('[report-url]')
      expect(outcome.report).toContain('exports no ISSUE_FORM_DROPDOWN_OPTIONS')
    })

    test('an archived label that is still an active one fails', async () => {
      appendFileSync(
        join(root, '.github/labels.yml'),
        "\narchived:\n  - name: domain:tables\n    color: '111111'\n    description: ''\n"
      )
      const outcome = await runIssueTaxonomyDrift(root)
      expect(outcome.report).toContain(
        '[archived] .github/labels.yml: archived label "domain:tables" is also an active label'
      )
    })
  })
})
