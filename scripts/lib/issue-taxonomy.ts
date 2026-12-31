/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The issue taxonomy — one reader for `.github/labels.yml` and the issue forms in
 * `.github/ISSUE_TEMPLATE/`.
 *
 * Every consumer goes through this module: the `Issue Taxonomy Drift` check,
 * `scripts/dev/sync-labels.ts`, `scripts/dev/relabel-issues.ts` and
 * `scripts/dev/file-issue.ts`. That is what makes "the forms, the labels and the
 * filer agree" checkable: there is one parser, so a disagreement is a
 * disagreement in the FILES, never between two readings of them.
 *
 * Fails closed: a malformed file throws {@link TaxonomyError} rather than
 * reading as an empty vocabulary, because an empty vocabulary would make every
 * downstream comparison pass.
 *
 * ADR: `docs/architecture/decisions/048-github-issue-taxonomy.md`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from './drift/walk'

export const LABELS_PATH = '.github/labels.yml'
export const ISSUE_TEMPLATE_DIR = '.github/ISSUE_TEMPLATE'
export const TRIAGE_WORKFLOW_PATH = '.github/workflows/issue-triage.yml'
export const PUBLIC_REPOSITORY = 'sovrium/sovrium'
export const ADVISORY_URL = 'https://github.com/sovrium/sovrium/security/advisories/new'

export class TaxonomyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TaxonomyError'
  }
}

// =============================================================================
// labels.yml
// =============================================================================

export interface Axis {
  readonly color: string
  readonly required: string
  /** value → description. The label name is `<axis>:<value>`. */
  readonly values: Readonly<Record<string, string>>
  /** Values with no directory in the specification suite, each with its reason. */
  readonly extras: Readonly<Record<string, string>>
  /** Specification-suite directories that are deliberately not values, with reasons. */
  readonly excluded: Readonly<Record<string, string>>
}

export interface LegacyEntry {
  readonly type?: string
  readonly labels: readonly string[]
  readonly tracking?: string
  readonly discussion: boolean
  readonly remove: boolean
  readonly closeReason?: string
}

export interface DeclaredLabel {
  readonly name: string
  readonly color: string
  readonly description: string
}

export interface Taxonomy {
  readonly repository: string
  readonly types: readonly string[]
  readonly axes: Readonly<Record<string, Axis>>
  readonly standalone: readonly DeclaredLabel[]
  readonly legacyMap: Readonly<Record<string, LegacyEntry>>
  /** Labels kept as history: never created, edited, pruned, or reported undeclared. */
  readonly archived: readonly DeclaredLabel[]
}

/** The axes the taxonomy must declare. A file missing one is malformed, not small. */
export const REQUIRED_AXES = ['domain', 'bug', 'feature', 'status', 'source'] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const stringRecord = (value: unknown, where: string): Readonly<Record<string, string>> => {
  if (value === undefined) return {}
  if (!isRecord(value)) throw new TaxonomyError(`${LABELS_PATH}: ${where} must be a mapping`)
  for (const [key, text] of Object.entries(value)) {
    if (typeof text !== 'string' || text.trim() === '')
      throw new TaxonomyError(`${LABELS_PATH}: ${where}.${key} needs a non-empty description`)
  }
  return value as Record<string, string>
}

const parseAxis = (name: string, raw: unknown): Axis => {
  if (!isRecord(raw)) throw new TaxonomyError(`${LABELS_PATH}: axes.${name} must be a mapping`)
  const { color } = raw
  if (typeof color !== 'string' || !/^[0-9a-f]{6}$/.test(color))
    throw new TaxonomyError(`${LABELS_PATH}: axes.${name}.color must be six lowercase hex digits`)
  const values = stringRecord(raw['values'], `axes.${name}.values`)
  if (Object.keys(values).length === 0)
    throw new TaxonomyError(`${LABELS_PATH}: axes.${name} declares no values`)
  return {
    color,
    required: typeof raw['required'] === 'string' ? raw['required'] : 'optional',
    values,
    extras: stringRecord(raw['extras'], `axes.${name}.extras`),
    excluded: stringRecord(raw['excluded'], `axes.${name}.excluded`),
  }
}

const parseLegacy = (key: string, raw: unknown): LegacyEntry => {
  if (!isRecord(raw)) throw new TaxonomyError(`${LABELS_PATH}: legacyMap.${key} must be a mapping`)
  const labels = raw['labels'] ?? []
  if (!Array.isArray(labels) || labels.some((l) => typeof l !== 'string'))
    throw new TaxonomyError(`${LABELS_PATH}: legacyMap.${key}.labels must be a list of names`)
  return {
    ...(typeof raw['type'] === 'string' ? { type: raw['type'] } : {}),
    labels: labels as string[],
    ...(typeof raw['tracking'] === 'string' ? { tracking: raw['tracking'] } : {}),
    discussion: raw['discussion'] === true,
    remove: raw['remove'] === true,
    ...(typeof raw['closeReason'] === 'string' ? { closeReason: raw['closeReason'] } : {}),
  }
}

/**
 * The `archived:` section: labels a retired process left on closed issues and
 * pull requests. They are KEPT exactly as the tracker holds them — the sync
 * never creates, edits or prunes one, and never lists it as undeclared — so
 * the history that carries them stays filterable. The colour and description
 * record the tracker's current values; a description may be empty because the
 * tracker's is. Pure. Throws {@link TaxonomyError}.
 */
const parseArchived = (raw: unknown): readonly DeclaredLabel[] => {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new TaxonomyError(`${LABELS_PATH}: archived must be a list`)
  return raw.map((entry, index): DeclaredLabel => {
    if (
      !isRecord(entry) ||
      typeof entry['name'] !== 'string' ||
      entry['name'].trim() === '' ||
      typeof entry['color'] !== 'string' ||
      !/^[0-9a-f]{6}$/.test(entry['color']) ||
      typeof entry['description'] !== 'string'
    )
      throw new TaxonomyError(
        `${LABELS_PATH}: archived[${index}] needs name, color (six lowercase hex digits), description`
      )
    return { name: entry['name'], color: entry['color'], description: entry['description'] }
  })
}

/** Parse and validate `labels.yml`. Pure. Throws {@link TaxonomyError}. */
export const parseTaxonomy = (text: string): Taxonomy => {
  const raw: unknown = Bun.YAML.parse(text)
  if (!isRecord(raw)) throw new TaxonomyError(`${LABELS_PATH}: not a mapping`)
  const { types } = raw
  if (!Array.isArray(types) || types.length === 0 || types.some((t) => typeof t !== 'string'))
    throw new TaxonomyError(`${LABELS_PATH}: types must be a non-empty list of names`)
  const rawAxes = raw['axes']
  if (!isRecord(rawAxes)) throw new TaxonomyError(`${LABELS_PATH}: axes must be a mapping`)
  const axes = Object.fromEntries(
    Object.entries(rawAxes).map(([name, axis]) => [name, parseAxis(name, axis)])
  )
  for (const required of REQUIRED_AXES) {
    if (!(required in axes)) throw new TaxonomyError(`${LABELS_PATH}: axis "${required}" missing`)
  }
  const rawStandalone = raw['standalone'] ?? []
  if (!Array.isArray(rawStandalone))
    throw new TaxonomyError(`${LABELS_PATH}: standalone must be a list`)
  const standalone = rawStandalone.map((entry, index): DeclaredLabel => {
    if (
      !isRecord(entry) ||
      typeof entry['name'] !== 'string' ||
      typeof entry['color'] !== 'string' ||
      typeof entry['description'] !== 'string'
    )
      throw new TaxonomyError(`${LABELS_PATH}: standalone[${index}] needs name, color, description`)
    return { name: entry['name'], color: entry['color'], description: entry['description'] }
  })
  const rawLegacy = raw['legacyMap'] ?? {}
  if (!isRecord(rawLegacy)) throw new TaxonomyError(`${LABELS_PATH}: legacyMap must be a mapping`)
  return {
    repository: typeof raw['repository'] === 'string' ? raw['repository'] : PUBLIC_REPOSITORY,
    types: types as string[],
    axes,
    standalone,
    legacyMap: Object.fromEntries(
      Object.entries(rawLegacy).map(([key, entry]) => [key, parseLegacy(key, entry)])
    ),
    archived: parseArchived(raw['archived']),
  }
}

export const loadTaxonomy = (root: string = REPO_ROOT): Taxonomy =>
  parseTaxonomy(readFileSync(join(root, LABELS_PATH), 'utf-8'))

/** Every label the taxonomy declares, axis labels first. Pure. */
export const declaredLabels = (taxonomy: Taxonomy): readonly DeclaredLabel[] => [
  ...Object.entries(taxonomy.axes).flatMap(([axis, spec]) =>
    Object.entries(spec.values).map(([value, description]) => ({
      name: `${axis}:${value}`,
      color: spec.color,
      description,
    }))
  ),
  ...taxonomy.standalone,
]

export const axisValues = (taxonomy: Taxonomy, axis: string): readonly string[] =>
  Object.keys(taxonomy.axes[axis]?.values ?? {})

// =============================================================================
// The one tracker, and the archived labels
// =============================================================================

/**
 * Why a `--tracker` flag or a `tracker` input field is refused, or null. Pure.
 *
 * There is one tracker, the public one on GitHub, so naming it is allowed and
 * changes nothing. Any OTHER name is refused rather than ignored: a caller that
 * believes a text is going somewhere private must never have it published.
 */
export const trackerProblem = (...named: readonly (string | undefined)[]): string | null => {
  const other = named.find((name) => name !== undefined && name !== 'github')
  return other === undefined
    ? null
    : `tracker "${other}": the only tracker is the public one, github. What must stay private is handled privately by the maintainer: .claude/rules/issues.md`
}

/**
 * An archived label is history, so it must not ALSO be live: not an active
 * label (the sync would edit it), not a `legacyMap` key or target (the sync
 * would rename or recreate it), and not archived twice. Pure.
 */
export const archivedFindings = (taxonomy: Taxonomy): readonly string[] => {
  const active = new Set(declaredLabels(taxonomy).map((l) => l.name.toLowerCase()))
  const legacy = new Set(
    Object.entries(taxonomy.legacyMap).flatMap(([key, entry]) => [
      key.toLowerCase(),
      ...entry.labels.map((l) => l.toLowerCase()),
    ])
  )
  const seen = new Set<string>()
  return taxonomy.archived.flatMap((label): string[] => {
    const name = label.name.toLowerCase()
    const duplicate = seen.has(name)
    seen.add(name)
    const where = `${LABELS_PATH}: archived label "${label.name}"`
    return [
      ...(duplicate ? [`${where} is declared twice`] : []),
      ...(active.has(name) ? [`${where} is also an active label`] : []),
      ...(legacy.has(name) ? [`${where} is also named by legacyMap`] : []),
    ]
  })
}

// =============================================================================
// Issue forms
// =============================================================================

/** One issue form per kind. `security` is deliberately absent: it is an advisory. */
export const FORM_FILES = {
  bug: 'bug.yml',
  'feature-config-option': 'feature-config-option.yml',
  'feature-engine-primitive': 'feature-engine-primitive.yml',
  'feature-recipe': 'feature-recipe.yml',
  task: 'task.yml',
} as const

export type IssueKind = keyof typeof FORM_FILES

export const ISSUE_KINDS = Object.keys(FORM_FILES) as readonly IssueKind[]

/**
 * The Agent brief: the optional section every form ends with, in this order.
 * Triage completes it; only then does an issue get `status:ready`.
 */
export const AGENT_BRIEF_IDS = [
  'acceptance-criteria',
  'affected-paths',
  'verification',
  'out-of-scope',
  'related',
] as const

/** The two checkboxes every form closes with, after the Agent brief. */
export const CLOSING_CHECKBOX_IDS = ['validated', 'ai-drafted'] as const

/** The shared tail, in order. */
export const SHARED_TAIL_IDS: readonly string[] = [...AGENT_BRIEF_IDS, ...CLOSING_CHECKBOX_IDS]

/** Form field id → the taxonomy axis its dropdown values are drawn from. */
export const AXIS_FIELDS: Readonly<Record<string, string>> = {
  domain: 'domain',
  'bug-kind': 'bug',
}

export type FieldKind = 'input' | 'textarea' | 'dropdown' | 'checkboxes'

export interface FormField {
  readonly id: string
  readonly kind: FieldKind
  readonly label: string
  readonly required: boolean
  /** Dropdown choices, or checkbox option labels. */
  readonly options: readonly string[]
  /** A textarea's `render` language: GitHub fences the answer in it. */
  readonly render?: string
}

export interface IssueForm {
  readonly file: string
  readonly name: string
  readonly type?: string
  readonly labels: readonly string[]
  readonly fields: readonly FormField[]
}

const FIELD_KINDS: ReadonlySet<string> = new Set(['input', 'textarea', 'dropdown', 'checkboxes'])

const parseField = (file: string, raw: Record<string, unknown>): FormField | null => {
  const kind = raw['type']
  if (kind === 'markdown') return null
  if (typeof kind !== 'string' || !FIELD_KINDS.has(kind))
    throw new TaxonomyError(`${file}: unknown body element type ${String(kind)}`)
  const { id } = raw
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id))
    throw new TaxonomyError(`${file}: every ${kind} needs an id of [A-Za-z0-9_-]`)
  const attributes = isRecord(raw['attributes']) ? raw['attributes'] : {}
  const { label } = attributes
  if (typeof label !== 'string' || label.trim() === '')
    throw new TaxonomyError(`${file}: field "${id}" has no label`)
  const rawOptions = Array.isArray(attributes['options']) ? attributes['options'] : []
  const options = rawOptions.map((option) =>
    isRecord(option) ? String(option['label'] ?? '') : String(option)
  )
  const validations = isRecord(raw['validations']) ? raw['validations'] : {}
  const { render } = attributes
  return {
    id,
    kind: kind as FieldKind,
    label,
    required: validations['required'] === true,
    options,
    ...(typeof render === 'string' ? { render } : {}),
  }
}

/** Parse one issue form. Pure. Throws {@link TaxonomyError}. */
export const parseForm = (file: string, text: string): IssueForm => {
  const raw: unknown = Bun.YAML.parse(text)
  if (!isRecord(raw) || typeof raw['name'] !== 'string' || !Array.isArray(raw['body']))
    throw new TaxonomyError(`${file}: an issue form needs name and body`)
  const fields = raw['body']
    .filter(isRecord)
    .map((element) => parseField(file, element))
    .filter((field): field is FormField => field !== null)
  const ids = fields.map((f) => f.id)
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index)
  if (duplicate !== undefined) throw new TaxonomyError(`${file}: duplicate field id "${duplicate}"`)
  const { labels } = raw
  return {
    file,
    name: raw['name'],
    ...(typeof raw['type'] === 'string' ? { type: raw['type'] } : {}),
    labels: Array.isArray(labels) ? labels.map(String) : [],
    fields,
  }
}

export const loadForm = (kind: IssueKind, root: string = REPO_ROOT): IssueForm => {
  const file = `${ISSUE_TEMPLATE_DIR}/${FORM_FILES[kind]}`
  return parseForm(file, readFileSync(join(root, file), 'utf-8'))
}

export const loadForms = (root: string = REPO_ROOT): Readonly<Record<IssueKind, IssueForm>> =>
  Object.fromEntries(ISSUE_KINDS.map((kind) => [kind, loadForm(kind, root)])) as Record<
    IssueKind,
    IssueForm
  >

// =============================================================================
// Issue bodies — the shape GitHub writes when a form is submitted
// =============================================================================

/** What GitHub writes for an unanswered optional field. */
export const NO_RESPONSE = '_No response_'

export type FieldValue = string | boolean | readonly string[]

const renderValue = (field: FormField, value: FieldValue | undefined): string => {
  if (field.kind === 'checkboxes') {
    const checked = new Set(
      value === true
        ? field.options
        : Array.isArray(value)
          ? value
          : typeof value === 'string' && value !== ''
            ? [value]
            : []
    )
    return field.options
      .map((option) => `- [${checked.has(option) ? 'X' : ' '}] ${option}`)
      .join('\n')
  }
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return NO_RESPONSE
  return field.render === undefined ? text : `\`\`\`${field.render}\n${text}\n\`\`\``
}

/**
 * Render an issue body exactly as GitHub renders a submitted form: one
 * `### <label>` section per field, in form order. An agent-filed issue is
 * therefore indistinguishable from a form-filed one, and the triage workflow
 * parses both the same way. Pure.
 */
export const renderIssueBody = (
  form: IssueForm,
  values: Readonly<Record<string, FieldValue>>
): string =>
  form.fields
    .map((field) => `### ${field.label}\n\n${renderValue(field, values[field.id])}`)
    .join('\n\n') + '\n'

/** The `### <heading>` sections of a body, heading → trimmed text. Pure. */
export const parseIssueSections = (body: string): ReadonlyMap<string, string> => {
  const sections = new Map<string, string>()
  const parts = body.replaceAll('\r\n', '\n').split(/^### /m).slice(1)
  for (const part of parts) {
    const newline = part.indexOf('\n')
    const heading = (newline === -1 ? part : part.slice(0, newline)).trim()
    const text = newline === -1 ? '' : part.slice(newline + 1).trim()
    sections.set(heading, text)
  }
  return sections
}

// =============================================================================
// Legacy labels: the one-target rename rule and the draft row
// =============================================================================

/** An axis value without its `axis:` prefix (`bug:regression` -> `regression`). Pure. */
export const bare = (axis: string, value: string): string =>
  value.startsWith(`${axis}:`) ? value.slice(axis.length + 1) : value

/** The kind axis an Issue Type carries, if any. Pure. */
export const kindAxis = (type: string): 'bug' | 'feature' | null =>
  type === 'Bug' ? 'bug' : type === 'Feature' ? 'feature' : null

/**
 * The legacy entries naming exactly one target label. `issues:sync-labels`
 * RENAMES these in place (`config` -> `feature:config-option`), so after a sync
 * an issue carries the target, not the legacy key. Pure — the one rule both the
 * sync and the legacy draft read.
 */
export const oneTargetLegacyEntries = (
  taxonomy: Taxonomy
): readonly { readonly legacy: string; readonly target: string; readonly entry: LegacyEntry }[] =>
  Object.entries(taxonomy.legacyMap).flatMap(([legacy, entry]) =>
    entry.labels.length === 1 && entry.labels[0] !== undefined
      ? [{ legacy: legacy.toLowerCase(), target: entry.labels[0], entry }]
      : []
  )

/** A relabel CSV row drafted from legacy labels (the six base columns). */
export interface LegacyDraft {
  readonly issue: number
  readonly type: string
  readonly domain: string
  readonly kind: string
  readonly status: string
  readonly source: string
}

/**
 * A draft row for one issue from its legacy labels alone. Pure.
 *
 * A label matches by its legacy key, or — on an issue with NO Issue Type yet
 * (`issueType` null) — by the target a sync renamed it to, so the draft still
 * works after `issues:sync-labels` ran without `--prune`. A typed issue was
 * already triaged: its `domain:docs` is a choice, not a renamed
 * `documentation`, so renamed targets alone never draft it.
 */
export const legacyRow = (
  taxonomy: Taxonomy,
  issue: number,
  labels: readonly string[],
  issueType: string | null = null
): LegacyDraft | null => {
  const renamed = new Map(
    issueType === null
      ? oneTargetLegacyEntries(taxonomy).map(({ target, entry }) => [target.toLowerCase(), entry])
      : []
  )
  const entries = labels.flatMap((label) => {
    const entry = taxonomy.legacyMap[label.toLowerCase()] ?? renamed.get(label.toLowerCase())
    return entry === undefined ? [] : [entry]
  })
  if (entries.length === 0) return null
  const type = entries.find((e) => e.type !== undefined)?.type ?? ''
  const mapped = entries.flatMap((e) => e.labels)
  const pick = (axis: string): string =>
    bare(axis, mapped.find((l) => l.startsWith(`${axis}:`)) ?? '')
  const axis = kindAxis(type)
  return {
    issue,
    type,
    domain: pick('domain'),
    kind: axis === null ? '' : pick(axis),
    status: '',
    source: pick('source'),
  }
}
