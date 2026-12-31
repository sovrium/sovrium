#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Apply a reviewed relabelling table to the issues of sovrium/sovrium.
 *
 * Usage:
 *   bun run issues:relabel -- --csv <file>            # dry run: reads each issue, prints the diff
 *   bun run issues:relabel -- --csv <file> --apply    # sets the Type and edits the labels
 *   bun run issues:relabel -- --draft-legacy [--state closed|open|all]
 *                                                     # prints a CSV drafted from legacyMap
 *
 * Optional columns (an unknown column is refused, so a typo never reads as empty):
 *
 *   action        ''                 relabel in place (the default)
 *                 close-not-planned  relabel, then close as not planned
 *                 close-fixed        relabel, then close as completed
 *                 close-duplicate    relabel, then close as a duplicate of `duplicate_of`
 *   new_title     a new title (`gh issue edit --title`)
 *   body_file     a Markdown file: the new body (`gh issue edit --body-file`)
 *   comment_file  a Markdown file posted as a comment BEFORE closing
 *   duplicate_of  the canonical issue's number, for close-duplicate
 *   extra_labels  `;`-separated declared labels to add (`good first issue`)
 *   parent        attach the issue as a sub-issue of this GitHub issue number
 *   sequence      informational, printed; `after-decision` rows are REFUSED
 *                 under --apply (skipped, and the run exits 1)
 *
 * Every text a row posts (`new_title`, `body_file`, `comment_file`) passes the
 * same scrub as `file-issue.ts` (`scripts/lib/issue-scrub.ts`).
 *
 * Order on GitHub: title/body, Type and labels, parent,
 * comment, close. Dry run by default; every write needs `--apply`.
 *
 * Every step is skipped when the live issue shows it done (title/body, parent,
 * comment by marker or text, close), so re-applying a CSV after an
 * interruption finishes only what is left (`.claude/rules/issues.md` §5).
 *
 * The CSV has a header row and the columns `issue,type,domain,kind,status,source`
 * (`source` optional); a line starting with `#` and no digit is a comment. An EMPTY cell leaves that axis untouched, so the same
 * format serves the full open-issue cleanup and the mechanical legacy pass over
 * closed issues. `kind` is the bare value (`regression`, `config-option`) or the
 * full label (`bug:regression`). Every row is validated against
 * `.github/labels.yml` before anything is read from GitHub; one bad row stops
 * the whole run.
 *
 * Applying a row replaces the issue's labels on each axis it names and removes
 * every legacy label (`legacyMap`), leaving every other label alone. A row's Type
 * also removes the kind labels that Type cannot carry: `feature:` on a Bug, `bug:`
 * on a Feature, both on any other Type.
 *
 * ADR: `docs/architecture/decisions/048-github-issue-taxonomy.md`.
 */

import { readFileSync } from 'node:fs'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { ghJson, ghList, ghOk, liveGh, type GhError, type GhRunner } from '../lib/github-cli'
import {
  githubCommentBodies,
  isAlreadyPosted,
  normaliseText,
  withCommentMarker,
} from '../lib/issue-comments'
import { loadAgentNames, publicFindings } from '../lib/issue-scrub'
import {
  axisValues,
  bare,
  declaredLabels,
  kindAxis,
  legacyRow,
  loadTaxonomy,
  type Taxonomy,
} from '../lib/issue-taxonomy'

export interface RelabelRow {
  readonly issue: number
  readonly type: string
  readonly domain: string
  readonly kind: string
  readonly status: string
  readonly source: string
  /** One of {@link ROW_ACTIONS}; `''` relabels in place. */
  readonly action?: string
  /** A Markdown file: the new body. */
  readonly bodyFile?: string
  readonly newTitle?: string
  /** A Markdown file posted as a comment before closing. */
  readonly commentFile?: string
  readonly duplicateOf?: number
  readonly extraLabels?: readonly string[]
  readonly parent?: number
  readonly sequence?: string
}

/** The row actions besides relabelling in place. */
export const ROW_ACTIONS = ['close-not-planned', 'close-fixed', 'close-duplicate'] as const

/** GitHub's `state_reason` per close action (REST `PATCH /issues/{n}`). */
export const CLOSE_REASONS: Readonly<Record<string, string>> = {
  'close-not-planned': 'not_planned',
  'close-fixed': 'completed',
  'close-duplicate': 'duplicate',
}

/** A row whose `sequence` is this waits on a decision of the maintainer: never applied. */
export const AFTER_DECISION = 'after-decision'

/**
 * True for `after-decision` and for any cell that STARTS with it as a word
 * (`after-decision: ask the owner`, `after-decision (maintainer)`), so a note appended to
 * the cell never turns a guarded row into an applied one. Pure.
 */
export const isAfterDecision = (sequence: string | undefined): boolean =>
  /^after-decision\b/i.test((sequence ?? '').trim())

export const OPTIONAL_COLUMNS = [
  'source',
  'action',
  'new_title',
  'body_file',
  'comment_file',
  'duplicate_of',
  'extra_labels',
  'parent',
  'sequence',
] as const

export const CSV_COLUMNS = ['issue', 'type', 'domain', 'kind', 'status', 'source'] as const

/** Split one CSV line, honouring double quotes. Pure. */
export const splitCsvLine = (line: string): readonly string[] => {
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quoted && char === '"' && line[index + 1] === '"') {
      cell += '"'
      index += 1
    } else if (char === '"') {
      quoted = !quoted
    } else if (char === ',' && !quoted) {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += char
    }
  }
  cells.push(cell.trim())
  return cells
}

/** Parse the table. Pure. Throws on a malformed header or issue number. */
export const parseRelabelCsv = (text: string): readonly RelabelRow[] => {
  const lines = text
    .replaceAll('\r\n', '\n')
    .split('\n')
    .filter((line) => line.trim() !== '' && !/^\s*#(?!\d)/.test(line))
  const [header, ...rows] = lines
  if (header === undefined) throw new Error('relabel CSV is empty')
  const columns = splitCsvLine(header).map((c) => c.toLowerCase())
  for (const required of CSV_COLUMNS.slice(0, 5)) {
    if (!columns.includes(required)) throw new Error(`relabel CSV header lacks "${required}"`)
  }
  const known = new Set<string>([...CSV_COLUMNS, ...OPTIONAL_COLUMNS])
  const unknown = columns.filter((c) => !known.has(c))
  if (unknown.length > 0)
    throw new Error(`relabel CSV has unknown column(s): ${unknown.join(', ')}`)
  return rows.map((line, index) => {
    const cells = splitCsvLine(line)
    const cell = (name: string): string => cells[columns.indexOf(name)] ?? ''
    const number = (name: string): number | undefined => {
      const raw = cell(name).replace(/^#/, '')
      if (raw === '') return undefined
      const value = Number(raw)
      if (!Number.isInteger(value) || value <= 0)
        throw new Error(
          `relabel CSV row ${index + 2}: ${name} "${cell(name)}" is not an issue number`
        )
      return value
    }
    const issue = number('issue')
    if (issue === undefined)
      throw new Error(`relabel CSV row ${index + 2}: "${cell('issue')}" is not an issue number`)
    const duplicateOf = number('duplicate_of')
    const parent = number('parent')
    const extraLabels = cell('extra_labels')
      .split(';')
      .map((l) => l.trim())
      .filter(Boolean)
    return {
      issue,
      type: cell('type'),
      domain: cell('domain'),
      kind: cell('kind'),
      status: cell('status'),
      source: cell('source'),
      action: cell('action'),
      bodyFile: cell('body_file'),
      newTitle: cell('new_title'),
      commentFile: cell('comment_file'),
      ...(duplicateOf === undefined ? {} : { duplicateOf }),
      extraLabels,
      ...(parent === undefined ? {} : { parent }),
      sequence: cell('sequence'),
    }
  })
}

/** Every problem with one row, against the taxonomy. Pure. */
export const validateRow = (taxonomy: Taxonomy, row: RelabelRow): readonly string[] => {
  const problems: string[] = []
  const at = `#${row.issue}`
  if (row.type !== '' && !taxonomy.types.includes(row.type))
    problems.push(`${at}: type "${row.type}" is not one of ${taxonomy.types.join(', ')}`)
  const check = (axis: string, value: string): void => {
    if (value !== '' && !axisValues(taxonomy, axis).includes(bare(axis, value)))
      problems.push(`${at}: "${value}" is not a ${axis}: value`)
  }
  check('domain', row.domain)
  check('status', row.status)
  check('source', row.source)
  if (row.kind !== '') {
    const axis = kindAxis(row.type)
    if (axis === null) problems.push(`${at}: a kind needs type Bug or Feature, not "${row.type}"`)
    else check(axis, row.kind)
  }
  const action = row.action ?? ''
  if (action !== '' && !(ROW_ACTIONS as readonly string[]).includes(action))
    problems.push(`${at}: action "${action}" is not empty or one of ${ROW_ACTIONS.join(', ')}`)
  if (action === 'close-duplicate' && row.duplicateOf === undefined)
    problems.push(`${at}: close-duplicate needs duplicate_of`)
  if (row.duplicateOf !== undefined && action !== 'close-duplicate')
    problems.push(`${at}: duplicate_of applies to close-duplicate rows only`)
  if (row.duplicateOf === row.issue || row.parent === row.issue)
    problems.push(`${at}: an issue cannot be its own duplicate or parent`)
  const declared = new Set(declaredLabels(taxonomy).map((l) => l.name))
  for (const label of row.extraLabels ?? []) {
    if (!declared.has(label)) problems.push(`${at}: extra label "${label}" is not in labels.yml`)
  }
  return problems
}

export interface IssueState {
  readonly labels: readonly string[]
  readonly type: string | null
  readonly state?: string
  /** The numeric id the sub-issue and duplicate endpoints take (not the number). */
  readonly id?: number
  /** The live title and body; absent means unknown, so an edit is always sent. */
  readonly title?: string
  readonly body?: string
}

export interface IssuePlan {
  readonly issue: number
  readonly setType?: string
  readonly add: readonly string[]
  readonly remove: readonly string[]
}

/** The edit that brings one issue to its row. Pure. */
export const planIssue = (taxonomy: Taxonomy, row: RelabelRow, state: IssueState): IssuePlan => {
  const targets: Array<readonly [string, string]> = []
  if (row.domain !== '') targets.push(['domain', `domain:${bare('domain', row.domain)}`])
  if (row.status !== '') targets.push(['status', `status:${bare('status', row.status)}`])
  if (row.source !== '') targets.push(['source', `source:${bare('source', row.source)}`])
  const axis = kindAxis(row.type)
  if (row.kind !== '' && axis !== null) targets.push([axis, `${axis}:${bare(axis, row.kind)}`])
  const managed = new Set(targets.map(([prefix]) => prefix).filter((p) => p !== 'source'))
  // A row's Type also clears the kind axes that Type does not have. Its own axis
  // is managed only when the kind cell names a value: empty leaves it untouched.
  if (row.type !== '') {
    for (const kindPrefix of ['bug', 'feature']) {
      if (kindPrefix !== axis) managed.add(kindPrefix)
    }
  }
  const legacy = new Set(Object.keys(taxonomy.legacyMap).map((l) => l.toLowerCase()))
  const wanted = new Set(targets.map(([, label]) => label))
  const remove = state.labels.filter((label) => {
    if (wanted.has(label)) return false
    if (legacy.has(label.toLowerCase())) return true
    const prefix = label.includes(':') ? label.slice(0, label.indexOf(':')) : ''
    return managed.has(prefix)
  })
  for (const label of row.extraLabels ?? []) wanted.add(label)
  const add = [...wanted].filter((label) => !state.labels.includes(label))
  return {
    issue: row.issue,
    ...(row.type !== '' && row.type !== state.type ? { setType: row.type } : {}),
    add,
    remove,
  }
}

export const isNoop = (plan: IssuePlan): boolean =>
  plan.setType === undefined && plan.add.length === 0 && plan.remove.length === 0

export const describePlan = (plan: IssuePlan): string => {
  if (isNoop(plan)) return `#${plan.issue}: already conforms`
  const parts = [
    ...(plan.setType === undefined ? [] : [`type -> ${plan.setType}`]),
    ...plan.add.map((l) => `+${l}`),
    ...plan.remove.map((l) => `-${l}`),
  ]
  return `#${plan.issue}: ${parts.join('  ')}`
}

const readIssue = (gh: GhRunner, repo: string, issue: number): Effect.Effect<IssueState, GhError> =>
  ghJson<IssueState>(gh, [
    'api',
    `repos/${repo}/issues/${issue}`,
    '--jq',
    '{labels: [.labels[].name], type: (.type.name // null), state: .state, id: .id, title: .title, body: (.body // "")}',
  ])

/** The `gh` argv lists that apply one plan. Pure. */
export const planArgs = (repo: string, plan: IssuePlan): readonly (readonly string[])[] => [
  ...(plan.setType === undefined
    ? []
    : [
        [
          'api',
          '--method',
          'PATCH',
          `repos/${repo}/issues/${plan.issue}`,
          '-f',
          `type=${plan.setType}`,
        ],
      ]),
  ...(plan.add.length === 0 && plan.remove.length === 0
    ? []
    : [
        [
          'issue',
          'edit',
          String(plan.issue),
          '--repo',
          repo,
          ...(plan.add.length > 0 ? ['--add-label', plan.add.join(',')] : []),
          ...(plan.remove.length > 0 ? ['--remove-label', plan.remove.join(',')] : []),
        ],
      ]),
]

/** The texts a row posts, read from its files. */
export interface RowTexts {
  readonly title?: string
  readonly body?: string
  readonly comment?: string
}

/** Every problem with what a row would post. Pure. */
export const rowTextProblems = (
  row: RelabelRow,
  texts: RowTexts,
  agentNames: readonly string[]
): readonly string[] => {
  const at = `#${row.issue}`
  const check = (what: string, value: string | undefined): readonly string[] =>
    value === undefined
      ? []
      : value.trim() === ''
        ? [`${at}: ${what} is empty`]
        : publicFindings(value, agentNames).map((f) => `${at}: ${what} ${f}`)
  return [
    ...check('new_title', texts.title),
    ...check('body_file', texts.body),
    ...check('comment_file', texts.comment),
  ]
}

/** Read a row's files; a missing file throws, so a dry run proves every path. */
export const readRowTexts = (row: RelabelRow, read: (path: string) => string): RowTexts => ({
  ...(row.newTitle ? { title: row.newTitle } : {}),
  ...(row.bodyFile ? { body: read(row.bodyFile) } : {}),
  ...(row.commentFile ? { comment: read(row.commentFile) } : {}),
})

/** What a previous run already did for a row, read from the issue before planning. */
export interface RowDone {
  /** The row's `comment_file` is already one of the issue's comments. */
  readonly commentPosted?: boolean
  /** The row's `parent` already lists the issue among its sub-issues. */
  readonly parentAttached?: boolean
}

/**
 * The `gh` argv lists for the non-label part of a row, in order: title/body
 * edit, parent, comment, close. `ids` are the numeric ids of the row's issue
 * and of its duplicate (the REST endpoints take ids, not numbers). Each step a
 * previous run already completed — per `state` and `done` — is left out. Pure.
 */
export const rowActionArgs = (
  repo: string,
  row: RelabelRow,
  texts: RowTexts,
  state: IssueState,
  duplicateId: number | undefined,
  done: RowDone = {}
): readonly (readonly string[])[] => {
  const n = String(row.issue)
  const reason = CLOSE_REASONS[row.action ?? '']
  const open = (state.state ?? 'open').toLowerCase() === 'open'
  const newTitle = texts.title !== undefined && texts.title !== state.title
  const newBody =
    Boolean(row.bodyFile) &&
    (texts.body === undefined ||
      state.body === undefined ||
      normaliseText(texts.body) !== normaliseText(state.body))
  return [
    ...(newTitle || newBody
      ? [
          [
            'issue',
            'edit',
            n,
            '--repo',
            repo,
            ...(newTitle ? ['--title', texts.title as string] : []),
            ...(newBody ? ['--body-file', row.bodyFile as string] : []),
          ],
        ]
      : []),
    ...(row.parent === undefined || state.id === undefined || done.parentAttached === true
      ? []
      : [
          [
            'api',
            '--method',
            'POST',
            `repos/${repo}/issues/${row.parent}/sub_issues`,
            '-F',
            `sub_issue_id=${state.id}`,
          ],
        ]),
    ...(texts.comment === undefined || done.commentPosted === true
      ? []
      : [['issue', 'comment', n, '--repo', repo, '--body', withCommentMarker(texts.comment)]]),
    ...(reason === undefined || !open
      ? []
      : [
          [
            'api',
            '--method',
            'PATCH',
            `repos/${repo}/issues/${n}`,
            '-f',
            'state=closed',
            '-f',
            `state_reason=${reason}`,
            ...(reason === 'duplicate' && duplicateId !== undefined
              ? ['-F', `duplicate_issue_id=${duplicateId}`]
              : []),
          ],
        ]),
  ]
}

export interface RowResult {
  readonly plan: IssuePlan
  readonly actions: readonly (readonly string[])[]
  readonly refused: boolean
  /** Steps a previous run already completed, printed so the dry run says so. */
  readonly notes?: readonly string[]
}

const readId = (gh: GhRunner, repo: string, issue: number): Effect.Effect<number, GhError> =>
  ghJson<number>(gh, ['api', `repos/${repo}/issues/${issue}`, '--jq', '.id'])

/** What a previous run already did for this row, read from GitHub. */
const readDone = (
  gh: GhRunner,
  repo: string,
  row: RelabelRow,
  texts: RowTexts,
  state: IssueState
): Effect.Effect<RowDone, GhError> =>
  Effect.gen(function* () {
    const commentPosted =
      texts.comment !== undefined &&
      isAlreadyPosted(yield* githubCommentBodies(gh, repo, row.issue), texts.comment)
    const parentAttached =
      row.parent !== undefined &&
      state.id !== undefined &&
      (yield* ghList<{ readonly id: number }>(
        gh,
        `repos/${repo}/issues/${row.parent}/sub_issues`
      )).some((sub) => sub.id === state.id)
    return { commentPosted, parentAttached }
  })

/** The notes {@link describeRow} prints for the steps already done. Pure. */
export const doneNotes = (row: RelabelRow, done: RowDone): readonly string[] => [
  ...(done.parentAttached === true ? [`already a sub-issue of #${row.parent ?? ''}`] : []),
  ...(done.commentPosted === true ? ['comment already posted'] : []),
]

export const relabel = (
  gh: GhRunner,
  taxonomy: Taxonomy,
  rows: readonly RelabelRow[],
  options: { readonly apply: boolean; readonly read?: (path: string) => string }
): Effect.Effect<readonly RowResult[], GhError> =>
  Effect.gen(function* () {
    const results: RowResult[] = []
    const read = options.read ?? ((path: string) => readFileSync(path, 'utf-8'))
    for (const row of rows) {
      const state = yield* readIssue(gh, taxonomy.repository, row.issue)
      const plan = planIssue(taxonomy, row, state)
      const duplicateId =
        row.duplicateOf === undefined
          ? undefined
          : yield* readId(gh, taxonomy.repository, row.duplicateOf)
      const texts = readRowTexts(row, read)
      const done = yield* readDone(gh, taxonomy.repository, row, texts, state)
      const actions = rowActionArgs(taxonomy.repository, row, texts, state, duplicateId, done)
      const refused = options.apply && isAfterDecision(row.sequence)
      results.push({ plan, actions, refused, notes: doneNotes(row, done) })
      if (options.apply && !refused) {
        // Title/body first, then the Type and labels, then parent, comment, close.
        const isEdit = (args: readonly string[]): boolean =>
          args[0] === 'issue' && args[1] === 'edit'
        for (const args of [
          ...actions.filter(isEdit),
          ...planArgs(taxonomy.repository, plan),
          ...actions.filter((args) => !isEdit(args)),
        ])
          yield* ghOk(gh, args)
      }
    }
    return results
  })

export const describeRow = (result: RowResult, row: RelabelRow): string => {
  const extras = result.actions.map((a) =>
    a[1] === 'edit'
      ? 'edit title/body'
      : a[1] === 'comment'
        ? 'comment'
        : a.includes('POST')
          ? `sub-issue of #${row.parent ?? ''}`
          : `close (${(a.find((x) => x.startsWith('state_reason=')) ?? '').slice(13)})`
  )
  return [
    describePlan(result.plan),
    ...extras,
    ...(result.notes ?? []),
    ...(row.sequence ? [`[sequence: ${row.sequence}]`] : []),
    ...(result.refused ? ['REFUSED under --apply: waits on a decision'] : []),
  ].join('  ')
}

const csvLine = (row: RelabelRow): string =>
  [row.issue, row.type, row.domain, row.kind, row.status, row.source].join(',')

const fail = (message: string): never => {
  printStderr(`Error: ${message}`)
  process.exit(1)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const taxonomy = loadTaxonomy()
  if (args.includes('--draft-legacy')) {
    const state = args[args.indexOf('--state') + 1] ?? 'closed'
    // REST, not `gh issue list`: legacyRow needs each issue's Type.
    const issues = await Effect.runPromise(
      ghList<{
        readonly number: number
        readonly labels: readonly { readonly name: string }[]
        readonly type?: { readonly name: string } | null
        readonly pull_request?: unknown
      }>(liveGh, `repos/${taxonomy.repository}/issues?state=${state}`)
    )
    console.log(CSV_COLUMNS.join(','))
    for (const issue of issues.filter((i) => i.pull_request === undefined)) {
      const row = legacyRow(
        taxonomy,
        issue.number,
        issue.labels.map((l) => l.name),
        issue.type?.name ?? null
      )
      if (row !== null) console.log(csvLine(row))
    }
  } else {
    const csvIndex = args.indexOf('--csv')
    const csvPath = csvIndex === -1 ? undefined : args[csvIndex + 1]
    if (csvPath === undefined) fail('pass --csv <file> or --draft-legacy')
    const rows = parseRelabelCsv(readFileSync(csvPath as string, 'utf-8'))
    const agentNames = loadAgentNames()
    const read = (path: string): string => readFileSync(path, 'utf-8')
    const problems = rows.flatMap((row) => [
      ...validateRow(taxonomy, row),
      ...rowTextProblems(row, readRowTexts(row, read), agentNames),
    ])
    if (problems.length > 0) fail(`${problems.length} invalid row(s):\n  ${problems.join('\n  ')}`)
    const apply = args.includes('--apply')
    const result = await Effect.runPromise(
      Effect.result(relabel(liveGh, taxonomy, rows, { apply, read }))
    )
    if (result._tag === 'Failure') fail(result.failure.message)
    const results = result._tag === 'Success' ? result.success : []
    console.log(
      `Relabel ${rows.length} issue(s) (${apply ? 'applied' : 'dry run, nothing written'})`
    )
    results.forEach((r, i) => console.log(`  ${describeRow(r, rows[i] as RelabelRow)}`))
    const refused = results.filter((r) => r.refused).length
    if (refused > 0) fail(`${refused} row(s) refused: sequence ${AFTER_DECISION}`)
  }
}
