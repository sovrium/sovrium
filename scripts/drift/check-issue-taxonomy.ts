#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Issue Taxonomy Drift — the GitHub issue forms, the triage workflow, the
 * filing script and the shared report-URL builder all speak the vocabulary of
 * `.github/labels.yml`, and that vocabulary follows the specification suite.
 *
 * ## Why this check exists
 *
 * The taxonomy lives in five places that GitHub reads separately: the label
 * set (synced from `labels.yml`), five issue forms with their own dropdowns,
 * a workflow that turns form answers into labels, `scripts/dev/file-issue.ts`
 * which renders agent-filed issues, and the engine's own prefilled report URL.
 * None of them fails when another changes: a domain renamed in `labels.yml`
 * but not in a form produces issues whose answer maps to no label, silently,
 * and a field id renamed in `bug.yml` makes every prefilled link the engine
 * prints drop that answer, silently. ADR-048.
 *
 * ## What it holds
 *
 *   1. domain-set     `domain:` values == the top-level `specs/` directories,
 *                     minus `excluded` (each with a reason, each still a real
 *                     directory), plus `extras` (each NOT a directory).
 *   2. form-options   every axis dropdown (`domain`, `bug-kind`) lists exactly
 *                     that axis's values, and every form label is declared.
 *   3. form-type      every form sets a declared Issue Type.
 *   4. agent-brief    every form ends with the shared Agent brief and the two
 *                     closing checkboxes, same ids, same labels, same order.
 *   5. workflow       the triage workflow's value lists equal `labels.yml`, and
 *                     the headings it reads are the forms' field labels. The
 *                     SHAPE headings it derives a Type (and a `feature:` kind)
 *                     from must each be a label of exactly one form, the form
 *                     whose `type:` (and `feature:` label) the workflow sets.
 *   6. renderer       `renderIssueBody` emits one `### <label>` per form field,
 *                     in form order, and `file-issue.ts` reads the shared module.
 *   7. public-prose   no internal reference in any of these files.
 *   8. report-url     IF `src/**\/issue-report-url*.ts` exists, its exported
 *                     `ISSUE_FORM_FIELD_IDS` (form file name -> field ids)
 *                     names every form, and each list equals that form's ids;
 *                     and its exported `ISSUE_FORM_DROPDOWN_OPTIONS` (field id
 *                     -> options) lists every fixed-choice dropdown of every
 *                     form (the axis dropdowns `domain`/`bug-kind` excepted:
 *                     rule 2 holds those) with exactly the form's options, in
 *                     order, byte for byte — a prefilled value that is not an
 *                     option is silently dropped. Until that builder lands, the
 *                     check abstains, loudly.
 *   9. archived       an `archived:` label is history the sync keeps untouched,
 *                     so it may not also be an active label, a legacyMap key or
 *                     target, or archived twice.
 *
 * ENFORCING, no baseline, no ignore list. Skip flag: `--skip-issue-taxonomy`.
 */

import { readFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { listSubdirsSync, REPO_ROOT, walkSync } from '../lib/drift/walk'
import {
  AXIS_FIELDS,
  FORM_FILES,
  axisValues,
  ISSUE_KINDS,
  ISSUE_TEMPLATE_DIR,
  LABELS_PATH,
  loadForms,
  loadTaxonomy,
  parseIssueSections,
  renderIssueBody,
  SHARED_TAIL_IDS,
  TRIAGE_WORKFLOW_PATH,
  declaredLabels,
  archivedFindings,
  type IssueForm,
  type IssueKind,
  type Taxonomy,
} from '../lib/issue-taxonomy'
import { INTERNAL_REFERENCE } from '../lib/public-prose-references'
import type { DriftOutcome } from '../lib/drift-types'

/** The export the shared report-URL builder in `src/` must carry. */
export const REPORT_URL_EXPORT = 'ISSUE_FORM_FIELD_IDS'
/** The builder's export of every fixed-choice dropdown's options. */
export const REPORT_URL_DROPDOWN_EXPORT = 'ISSUE_FORM_DROPDOWN_OPTIONS'
export const FILE_ISSUE_PATH = 'scripts/dev/file-issue.ts'

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')

const diff = (expected: readonly string[], actual: readonly string[]): string => {
  const missing = expected.filter((x) => !actual.includes(x))
  const extra = actual.filter((x) => !expected.includes(x))
  return [
    missing.length > 0 ? `missing ${missing.join(', ')}` : '',
    extra.length > 0 ? `unexpected ${extra.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('; ')
}

// =============================================================================
// 1. domain-set
// =============================================================================

export const domainSetFindings = (
  taxonomy: Taxonomy,
  specDirs: readonly string[]
): readonly string[] => {
  const axis = taxonomy.axes['domain']
  if (axis === undefined) return ['labels.yml declares no domain axis']
  const values = Object.keys(axis.values)
  const extras = Object.keys(axis.extras)
  const excluded = Object.keys(axis.excluded)
  const findings: string[] = []
  for (const dir of excluded) {
    if (!specDirs.includes(dir))
      findings.push(`excluded "${dir}" is not a specs/ directory any more`)
  }
  for (const extra of extras) {
    if (specDirs.includes(extra))
      findings.push(`extra "${extra}" is a specs/ directory: move it to the values`)
    if (!values.includes(extra)) findings.push(`extra "${extra}" is not among the domain values`)
  }
  const expected = [...specDirs.filter((d) => !excluded.includes(d)), ...extras]
  if (!sameSet(expected, values))
    findings.push(`domain values vs specs/: ${diff(expected, values)}`)
  return findings
}

// =============================================================================
// 2-4. forms
// =============================================================================

export const formFindings = (
  taxonomy: Taxonomy,
  forms: Readonly<Record<IssueKind, IssueForm>>
): readonly string[] => {
  const declared = new Set(declaredLabels(taxonomy).map((l) => l.name))
  const reference = forms.bug.fields.filter((f) => SHARED_TAIL_IDS.includes(f.id))
  return ISSUE_KINDS.flatMap((kind) => {
    const form = forms[kind]
    const findings: string[] = []
    if (form.type === undefined || !taxonomy.types.includes(form.type))
      findings.push(`${form.file}: type "${form.type ?? ''}" is not a declared Issue Type`)
    for (const label of form.labels) {
      if (!declared.has(label)) findings.push(`${form.file}: label "${label}" is not in labels.yml`)
    }
    if (!form.labels.includes('status:needs-triage'))
      findings.push(`${form.file}: does not add status:needs-triage`)
    if (!form.fields.some((f) => f.id === 'domain'))
      findings.push(`${form.file}: has no domain dropdown`)
    for (const field of form.fields) {
      const axis = AXIS_FIELDS[field.id]
      if (axis === undefined) continue
      const values = axisValues(taxonomy, axis)
      if (field.kind !== 'dropdown') findings.push(`${form.file}: ${field.id} must be a dropdown`)
      else if (!sameSet(values, field.options))
        findings.push(
          `${form.file}: ${field.id} options vs ${axis}: ${diff(values, field.options)}`
        )
    }
    const tail = form.fields.slice(-SHARED_TAIL_IDS.length)
    if (tail.map((f) => f.id).join(',') !== SHARED_TAIL_IDS.join(','))
      findings.push(`${form.file}: does not end with the shared tail ${SHARED_TAIL_IDS.join(', ')}`)
    else
      tail.forEach((field, index) => {
        const ref = reference[index]
        if (
          ref !== undefined &&
          (ref.label !== field.label || ref.options.join() !== field.options.join())
        )
          findings.push(`${form.file}: ${field.id} differs from bug.yml's (label or options)`)
      })
    return findings
  })
}

// =============================================================================
// 5. workflow
// =============================================================================

const envValue = (workflow: string, name: string): string | null => {
  const match = new RegExp(`^\\s*${name}:\\s*'([^']*)'`, 'm').exec(workflow)
  return match?.[1] ?? null
}

export const workflowFindings = (
  taxonomy: Taxonomy,
  forms: Readonly<Record<IssueKind, IssueForm>>,
  workflow: string
): readonly string[] => {
  const findings: string[] = []
  const lists: Array<readonly [string, string]> = [
    ['DOMAIN_VALUES', 'domain'],
    ['BUG_KIND_VALUES', 'bug'],
  ]
  for (const [name, axis] of lists) {
    const raw = envValue(workflow, name)
    if (raw === null) findings.push(`${TRIAGE_WORKFLOW_PATH}: no ${name}`)
    else {
      const listed = raw.split(/\s+/).filter(Boolean)
      const values = axisValues(taxonomy, axis)
      if (!sameSet(values, listed))
        findings.push(`${TRIAGE_WORKFLOW_PATH}: ${name} vs ${axis}: ${diff(values, listed)}`)
    }
  }
  const headings: Array<readonly [string, string]> = [
    ['DOMAIN_HEADING', 'domain'],
    ['BUG_KIND_HEADING', 'bug-kind'],
    ['AI_HEADING', 'ai-drafted'],
  ]
  for (const [name, id] of headings) {
    const heading = envValue(workflow, name)
    const field = forms.bug.fields.find((f) => f.id === id)
    if (heading === null || field === undefined || heading !== field.label)
      findings.push(
        `${TRIAGE_WORKFLOW_PATH}: ${name} "${heading ?? ''}" is not bug.yml's ${id} label "${field?.label ?? ''}"`
      )
  }
  return [...findings, ...shapeFindings(forms, workflow)]
}

/**
 * The headings the workflow reads a body's FORM from: each env heading names the
 * one form it identifies, the Type the workflow then sets, and the `feature:`
 * label it adds (the workflow's shell hard-codes the same pairs; this table is
 * what holds them). `BUG_KIND_HEADING` doubles as the Bug form's shape.
 */
export const SHAPE_HEADINGS: ReadonlyArray<{
  readonly env: string
  readonly form: IssueKind
  readonly field: string
  readonly type: string
  readonly kindLabel: string | null
}> = [
  { env: 'BUG_KIND_HEADING', form: 'bug', field: 'bug-kind', type: 'Bug', kindLabel: null },
  {
    env: 'CONFIG_OPTION_HEADING',
    form: 'feature-config-option',
    field: 'schema-node',
    type: 'Feature',
    kindLabel: 'feature:config-option',
  },
  {
    env: 'ENGINE_PRIMITIVE_HEADING',
    form: 'feature-engine-primitive',
    field: 'why-not-composable',
    type: 'Feature',
    kindLabel: 'feature:engine-primitive',
  },
  {
    env: 'RECIPE_HEADING',
    form: 'feature-recipe',
    field: 'primitives',
    type: 'Feature',
    kindLabel: 'feature:recipe',
  },
  {
    env: 'TASK_HEADING',
    form: 'task',
    field: 'definition-of-done',
    type: 'Task',
    kindLabel: null,
  },
]

const shapeFindings = (
  forms: Readonly<Record<IssueKind, IssueForm>>,
  workflow: string
): readonly string[] =>
  SHAPE_HEADINGS.flatMap(({ env, form, field: id, type, kindLabel }) => {
    const heading = envValue(workflow, env)
    const target = forms[form]
    const field = target.fields.find((f) => f.id === id)
    const findings: string[] = []
    if (heading === null || field === undefined || heading !== field.label)
      findings.push(
        `${TRIAGE_WORKFLOW_PATH}: ${env} "${heading ?? ''}" is not ${target.file}'s ${id} label "${field?.label ?? ''}"`
      )
    else if (kindLabel !== null && !workflow.includes(`shape_kind="${kindLabel}"`))
      findings.push(`${TRIAGE_WORKFLOW_PATH}: ${env} is not paired with ${kindLabel} in the shell`)
    const elsewhere = ISSUE_KINDS.filter(
      (kind) => kind !== form && forms[kind].fields.some((f) => f.label === heading)
    )
    if (heading !== null && elsewhere.length > 0)
      findings.push(
        `${TRIAGE_WORKFLOW_PATH}: ${env} "${heading}" also heads ${elsewhere.map((k) => FORM_FILES[k]).join(', ')}, so it does not identify ${target.file}`
      )
    if (target.type !== type)
      findings.push(`${target.file}: type "${target.type ?? ''}", the workflow derives "${type}"`)
    if (kindLabel !== null && !target.labels.includes(kindLabel))
      findings.push(`${target.file}: does not carry ${kindLabel}, the workflow derives it`)
    return findings
  })

// =============================================================================
// 6. renderer + 7. public prose
// =============================================================================

export const rendererFindings = (
  forms: Readonly<Record<IssueKind, IssueForm>>,
  fileIssueSource: string
): readonly string[] => {
  const findings = ISSUE_KINDS.flatMap((kind) => {
    const form = forms[kind]
    const headings = [...parseIssueSections(renderIssueBody(form, {})).keys()]
    const labels = form.fields.map((f) => f.label)
    return headings.join('\n') === labels.join('\n')
      ? []
      : [`${form.file}: rendered headings differ from the form's field labels`]
  })
  if (!/from '\.\.\/lib\/issue-taxonomy'/.test(fileIssueSource))
    findings.push(
      `${FILE_ISSUE_PATH}: does not read the taxonomy through scripts/lib/issue-taxonomy.ts`
    )
  if (/labels\.yml'|ISSUE_TEMPLATE\//.test(fileIssueSource.replace(/^\s*\*.*$/gm, '')))
    findings.push(
      `${FILE_ISSUE_PATH}: names a taxonomy file of its own instead of the shared reader`
    )
  return findings
}

export const publicProseFindings = (files: Readonly<Record<string, string>>): readonly string[] =>
  Object.entries(files).flatMap(([path, content]) =>
    content
      .split('\n')
      .flatMap((line, index) =>
        INTERNAL_REFERENCE.test(line) ? [`${path}:${index + 1}: internal reference`] : []
      )
  )

// =============================================================================
// 8. report-url
// =============================================================================

export const reportUrlFindings = (
  builderPath: string,
  exported: unknown,
  forms: Readonly<Record<IssueKind, IssueForm>>
): readonly string[] => {
  if (typeof exported !== 'object' || exported === null || Array.isArray(exported))
    return [`${builderPath}: exports no ${REPORT_URL_EXPORT} (form file name -> field ids)`]
  const record = exported as Record<string, unknown>
  const files = ISSUE_KINDS.map((kind) => FORM_FILES[kind])
  const findings = Object.keys(record)
    .filter((file) => !(files as readonly string[]).includes(file))
    .map(
      (file) => `${builderPath}: ${REPORT_URL_EXPORT} names "${file}", which is not an issue form`
    )
  for (const kind of ISSUE_KINDS) {
    const file = FORM_FILES[kind]
    const ids = forms[kind].fields.map((f) => f.id)
    const listed = record[file]
    if (!Array.isArray(listed) || listed.some((id) => typeof id !== 'string'))
      findings.push(`${builderPath}: ${REPORT_URL_EXPORT}['${file}'] is not a list of field ids`)
    else if (!sameSet(ids, listed as string[]))
      findings.push(
        `${builderPath}: ${REPORT_URL_EXPORT}['${file}'] vs ${file}: ${diff(ids, listed as string[])}`
      )
  }
  return findings
}

/**
 * The builder's dropdown options against the forms, exactly. Every fixed-choice
 * dropdown (any dropdown that is not an axis field) must be listed, with the
 * form's options in the form's order; every listed id must be such a dropdown
 * in at least one form. Pure.
 */
export const dropdownOptionFindings = (
  builderPath: string,
  exported: unknown,
  forms: Readonly<Record<IssueKind, IssueForm>>
): readonly string[] => {
  if (typeof exported !== 'object' || exported === null || Array.isArray(exported))
    return [`${builderPath}: exports no ${REPORT_URL_DROPDOWN_EXPORT} (field id -> options)`]
  const record = exported as Record<string, unknown>
  const findings: string[] = []
  const seen = new Set<string>()
  for (const kind of ISSUE_KINDS) {
    const form = forms[kind]
    for (const field of form.fields) {
      if (field.kind !== 'dropdown' || AXIS_FIELDS[field.id] !== undefined) continue
      seen.add(field.id)
      const listed = record[field.id]
      if (!Array.isArray(listed) || listed.some((o) => typeof o !== 'string'))
        findings.push(
          `${builderPath}: ${REPORT_URL_DROPDOWN_EXPORT} has no option list for ${form.file}'s dropdown "${field.id}"`
        )
      else if ((listed as string[]).join('\n') !== field.options.join('\n'))
        findings.push(
          `${builderPath}: ${REPORT_URL_DROPDOWN_EXPORT}['${field.id}'] vs ${form.file}: ${
            sameSet(field.options, listed as string[])
              ? 'same options, different order'
              : diff(field.options, listed as string[])
          }`
        )
    }
  }
  for (const id of Object.keys(record)) {
    if (!seen.has(id))
      findings.push(
        `${builderPath}: ${REPORT_URL_DROPDOWN_EXPORT} names "${id}", which is no fixed-choice dropdown of any form`
      )
  }
  return findings
}

// =============================================================================
// Canaries
// =============================================================================

interface DomainProbe {
  readonly taxonomy: Taxonomy
  readonly specDirs: readonly string[]
}

const withoutDomain = (taxonomy: Taxonomy, drop: string): Taxonomy => {
  const axis = taxonomy.axes['domain']
  if (axis === undefined) return taxonomy
  const values = Object.fromEntries(Object.entries(axis.values).filter(([k]) => k !== drop))
  return { ...taxonomy, axes: { ...taxonomy.axes, domain: { ...axis, values } } }
}

const sampleDirs = (taxonomy: Taxonomy): readonly string[] => {
  const axis = taxonomy.axes['domain']
  return axis === undefined
    ? []
    : [
        ...Object.keys(axis.values).filter((v) => !(v in axis.extras)),
        ...Object.keys(axis.excluded),
      ]
}

/** Probes built from the real taxonomy, so they move with it. */
export const domainCanaries = (sample: Taxonomy): readonly Canary<DomainProbe>[] => [
  {
    name: 'agreeing tree',
    input: { taxonomy: sample, specDirs: sampleDirs(sample) },
    expect: 'silent',
    why: 'A taxonomy matching its tree reads as drift, so every run fails.',
  },
  {
    name: 'domain deleted from labels.yml',
    input: { taxonomy: withoutDomain(sample, 'tables'), specDirs: sampleDirs(sample) },
    expect: 'flag',
    why: 'A specs/ directory with no domain: label no longer reads as drift.',
  },
  {
    name: 'new specs/ directory',
    input: { taxonomy: sample, specDirs: [...sampleDirs(sample), 'brand-new-domain'] },
    expect: 'flag',
    why: 'A new spec domain would ship with no label and no form option.',
  },
]

// =============================================================================
// Run
// =============================================================================

const findReportBuilders = (root: string): readonly string[] =>
  walkSync({ root: join(root, 'src'), extensions: ['.ts'] }).filter((path) => {
    const name = basename(path)
    return name.startsWith('issue-report-url') && !name.endsWith('.test.ts')
  })

export const runIssueTaxonomyDrift = async (root: string = REPO_ROOT): Promise<DriftOutcome> => {
  const taxonomy = loadTaxonomy(root)
  const canaries = domainCanaries(taxonomy)
  runCanaries(
    'check-issue-taxonomy',
    canaries,
    (p) => domainSetFindings(p.taxonomy, p.specDirs).length > 0
  )
  const forms = loadForms(root)
  const specDirs = listSubdirsSync(join(root, 'specs')).map((p) => basename(p))
  const workflow = readFileSync(join(root, TRIAGE_WORKFLOW_PATH), 'utf-8')
  const fileIssue = readFileSync(join(root, FILE_ISSUE_PATH), 'utf-8')
  assertFloors([
    {
      check: 'check-issue-taxonomy',
      name: 'top-level specs/ directories',
      actual: specDirs.length,
      min: 20,
      why: 'The specs/ listing collapsed, so the domain comparison would read nothing.',
    },
    {
      check: 'check-issue-taxonomy',
      name: 'declared labels',
      actual: declaredLabels(taxonomy).length,
      min: 40,
      why: 'labels.yml lost most of its vocabulary, so every comparison would be over a stub.',
    },
  ])
  const prose = Object.fromEntries(
    [
      LABELS_PATH,
      TRIAGE_WORKFLOW_PATH,
      ...ISSUE_KINDS.map((k) => forms[k].file),
      `${ISSUE_TEMPLATE_DIR}/config.yml`,
    ].map((path) => [path, readFileSync(join(root, path), 'utf-8')] as const)
  )
  const builders = findReportBuilders(root)
  const builderFindings: string[] = []
  for (const builder of builders) {
    const module = (await import(builder)) as Record<string, unknown>
    builderFindings.push(
      ...reportUrlFindings(relative(root, builder), module[REPORT_URL_EXPORT], forms),
      ...dropdownOptionFindings(relative(root, builder), module[REPORT_URL_DROPDOWN_EXPORT], forms)
    )
  }
  const findings = [
    ...domainSetFindings(taxonomy, specDirs).map((f) => `[domain-set] ${f}`),
    ...formFindings(taxonomy, forms).map((f) => `[form] ${f}`),
    ...workflowFindings(taxonomy, forms, workflow).map((f) => `[workflow] ${f}`),
    ...rendererFindings(forms, fileIssue).map((f) => `[renderer] ${f}`),
    ...publicProseFindings(prose).map((f) => `[public-prose] ${f}`),
    ...builderFindings.map((f) => `[report-url] ${f}`),
    ...archivedFindings(taxonomy).map((f) => `[archived] ${f}`),
  ]
  censusLine('Issue Taxonomy Drift', [
    `${specDirs.length} specs/ dir(s), ${declaredLabels(taxonomy).length} label(s), ${ISSUE_KINDS.length} form(s)`,
    builders.length === 0
      ? `ABSTAINING on report-url: no src/**/issue-report-url*.ts yet`
      : `${builders.length} report-url builder(s)`,
    canaryCensus(canaries),
    'not covered: the live label set of the tracker (sync-labels dry run), dropdown prefill behaviour',
  ])
  if (findings.length === 0) {
    return {
      ok: true,
      report:
        'Issue Taxonomy Drift: specs/, the forms, the triage workflow and the filer agree with labels.yml.',
    }
  }
  return {
    ok: false,
    report: [
      `Issue Taxonomy Drift: ${findings.length} disagreement(s) with ${LABELS_PATH}:`,
      '',
      ...findings.map((f) => `  ${f}`),
      '',
      '  labels.yml is the source: change it first, then the forms, the DOMAIN_VALUES /',
      '  BUG_KIND_VALUES lists in the triage workflow, and the report-URL builder to match.',
      '  A new specs/ directory needs a domain: value, or an `excluded` entry with its reason.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  const outcome = await runIssueTaxonomyDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
