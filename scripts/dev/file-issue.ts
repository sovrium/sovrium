#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one entry point for filing an issue from this repository on its public
 * tracker, GitHub. Procedure and routing: `.claude/rules/issues.md`.
 *
 * Usage:
 *   bun run issues:file -- --input issue.json
 *                                                        # dry run: validates, dedupes, prints the issue
 *   bun run issues:file -- --input issue.json --apply
 *                                                        # creates it (or comments on the open duplicate)
 *   bun run issues:file -- --input issue.json --apply --status ready
 *                                                        # files it status:ready: the four brief fields are complete
 *   bun run issues:file -- --input issue.json --apply --new
 *                                                        # creates it even though a similar issue is open
 *   bun run issues:file -- --input issue.json --apply --comment-on 791
 *                                                        # posts it as a comment on open #791, which the
 *                                                        # search must have returned; nothing else comments
 *   bun run issues:file -- --comment 41 --body-file note.md
 *                                                        # dry run: scrubs and prints a comment for #41
 *   bun run issues:file -- --comment 41 --body-file note.md --apply
 *                                                        # posts exactly that text as a comment on #41
 *
 * There is one tracker, and it is public. Naming it (`--tracker github`, or the
 * input's `tracker` field) is allowed; any other name is refused, never ignored,
 * so a text meant to stay private is not published by a stale command. What must
 * stay private is not an issue: the maintainer handles it privately.
 *
 * Anything shaped like a secret is refused, and so is `security`: a
 * vulnerability is a private draft advisory, never an issue.
 *
 * Input (JSON):
 *   {
 *     "kind": "bug" | "feature-config-option" | "feature-engine-primitive" | "feature-recipe" | "task",
 *     "title": "one plain sentence a stranger understands",
 *     "fields": { "<form field id>": "answer", ..., "validated": true },
 *     "labels": ["good first issue"],         // optional extras, each declared in labels.yml
 *     "status": "needs-triage" | "ready"      // optional, or --status; default needs-triage
 *   }
 *
 * Status: every form files `status:needs-triage`, and so does this script by
 * default. `ready` replaces it, and is accepted only when the four Agent brief
 * fields that make an issue workable from its text alone are all written:
 * acceptance criteria, affected paths, verification and out of scope. Any of
 * them empty and `ready` is refused, naming the field. Flag and field both
 * given and different: refused.
 *
 * In order, it:
 *   1. refuses `kind: "security"` and prints the private advisory route instead;
 *   2. validates every field against the kind's issue form and `.github/labels.yml`
 *      (unknown ids, missing required answers, dropdown values, extra labels);
 *   3. refuses an empty Agent brief: an agent-filed issue arrives with its
 *      acceptance criteria and verification written (and, for `ready`, its
 *      affected paths and out of scope too);
 *   4. refuses anything shaped like a secret, and scrubs the title and body: nothing the `Public Content` gate refuses in
 *      the tree, no agent name, no business context (`issue-scrub.ts`);
 *   5. searches every issue, open and closed, for the
 *      same title or crash signature, and classifies each hit
 *      (`classifyMatch`: signature, near-identical, unrelated). Only an OPEN
 *      hit with the SAME `[sig:…]` is proposed as the place for this report,
 *      as a comment, and only `--apply --comment-on <N>` posts it there; a
 *      near-identical title is reported, never commented on; shared words
 *      alone count for nothing. A comment is posted once: a re-run that finds
 *      it already there writes nothing;
 *   6. renders the body exactly as the form would, and creates the issue with
 *      its Type and its labels (`source:agent` always, and its status) in one
 *      API call.
 *
 * Steps 1 to 5 run in a dry run too; only `--apply` writes.
 *
 * Comment mode (`--comment <N> --body-file <md>`) posts the given text and
 * nothing else — no form, no rendering, no dedupe — after the same scrub as
 * step 4. It is how a later fact reaches an existing issue ("Seen again while
 * preparing vX.Y.Z", "Still open at vX.Y.Z"). Dry run by default.
 *
 * Every comment either mode posts carries the hidden marker of
 * `scripts/lib/issue-comments.ts`, and is skipped ("already posted") when the
 * issue already holds it — by marker, or by the same text. Comment mode skips
 * too: re-running an interrupted `--apply` is the common case, and posting the
 * identical sentence twice on purpose never is. To say it again, change it.
 */

import { readFileSync } from 'node:fs'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { ghJson, ghOk, liveGh, type GhError, type GhRunner } from '../lib/github-cli'
import { githubCommentBodies, isAlreadyPosted, withCommentMarker } from '../lib/issue-comments'
import { loadAgentNames, publicFindings } from '../lib/issue-scrub'
import {
  ADVISORY_URL,
  AXIS_FIELDS,
  declaredLabels,
  ISSUE_KINDS,
  loadForms,
  loadTaxonomy,
  renderIssueBody,
  trackerProblem,
  type FieldValue,
  type IssueForm,
  type IssueKind,
  type Taxonomy,
} from '../lib/issue-taxonomy'

export interface IssueInput {
  readonly tracker?: string
  readonly kind: string
  readonly title: string
  readonly fields: Readonly<Record<string, FieldValue>>
  readonly labels?: readonly string[]
  readonly status?: string
}

export interface PreparedIssue {
  readonly kind: IssueKind
  readonly title: string
  readonly body: string
  readonly type: string
  readonly labels: readonly string[]
}

/** The fields an agent may never leave empty, whatever the form says. */
export const AGENT_REQUIRED_IDS = ['acceptance-criteria', 'verification'] as const

/** The statuses an agent may file with. Every form sets the first. */
export const FILING_STATUSES = ['needs-triage', 'ready'] as const
export type FilingStatus = (typeof FILING_STATUSES)[number]

/** The brief fields `ready` needs written: the issue is workable from its text alone. */
export const READY_REQUIRED_IDS = [
  'acceptance-criteria',
  'affected-paths',
  'verification',
  'out-of-scope',
] as const

/** The status to file with: the flag, the input field, or both agreeing. Pure. */
export const resolveStatus = (
  flag: string | undefined,
  field: string | undefined
): { readonly status: FilingStatus } | { readonly problem: string } => {
  const named = [flag, field].filter((v): v is string => v !== undefined && v !== '')
  const unknown = named.find((v) => !(FILING_STATUSES as readonly string[]).includes(v))
  if (unknown !== undefined)
    return { problem: `status "${unknown}" is not one of ${FILING_STATUSES.join(', ')}` }
  if (named.length === 2 && named[0] !== named[1])
    return { problem: `--status ${named[0]} disagrees with the input's status "${named[1]}"` }
  return { status: (named[0] ?? 'needs-triage') as FilingStatus }
}

/** The private route for a vulnerability. Printed, never executed. */
export const SECURITY_REFUSAL = [
  'A vulnerability is never a public issue. File it as a PRIVATE draft security advisory:',
  '',
  `  in a browser: ${ADVISORY_URL}`,
  '  or with gh:   gh api --method POST repos/sovrium/sovrium/security-advisories \\',
  "                  -f summary='<one line>' -f description='<impact, affected versions, repro>' \\",
  "                  -f severity=<low|medium|high|critical> -f 'cwe_ids[]=CWE-<n>' \\",
  "                  -f 'vulnerabilities[][package][ecosystem]=other' \\",
  "                  -f 'vulnerabilities[][package][name]=sovrium'",
  '',
  'The package is always sovrium. For a flaw in the desktop shell, start the summary with',
  '"Desktop app:".',
  '',
  'It is created as a draft, visible to maintainers only. Never publish it without the go.',
].join('\n')

const text = (value: FieldValue | undefined): string =>
  typeof value === 'string' ? value.trim() : ''

/** Every problem with an input, against its form and the taxonomy. Pure. */
export const validateInput = (
  taxonomy: Taxonomy,
  form: IssueForm,
  input: IssueInput
): readonly string[] => {
  const problems: string[] = []
  const ids = new Set(form.fields.map((f) => f.id))
  if (input.title.trim().length < 10)
    problems.push('title: write one plain sentence (10+ characters)')
  for (const id of Object.keys(input.fields)) {
    if (!ids.has(id)) problems.push(`fields.${id}: not a field of ${form.file}`)
  }
  for (const field of form.fields) {
    const value = input.fields[field.id]
    if (field.kind === 'checkboxes') {
      if (value !== undefined && typeof value !== 'boolean')
        problems.push(`fields.${field.id}: a checkbox takes true or false`)
      continue
    }
    if (value !== undefined && typeof value !== 'string')
      problems.push(`fields.${field.id}: must be a string`)
    const answer = text(value)
    if (field.required && answer === '')
      problems.push(`fields.${field.id}: required by ${form.file}`)
    if (field.kind === 'dropdown' && answer !== '' && !field.options.includes(answer))
      problems.push(`fields.${field.id}: "${answer}" is not one of: ${field.options.join(', ')}`)
  }
  for (const id of AGENT_REQUIRED_IDS) {
    if (text(input.fields[id]) === '')
      problems.push(`fields.${id}: an agent-filed issue needs a complete Agent brief`)
  }
  const status = resolveStatus(undefined, input.status)
  if ('problem' in status) problems.push(status.problem)
  else if (status.status === 'ready')
    for (const id of READY_REQUIRED_IDS.filter(
      (i) => !(AGENT_REQUIRED_IDS as readonly string[]).includes(i)
    ))
      if (text(input.fields[id]) === '')
        problems.push(`fields.${id}: status ready needs the four brief fields; this one is empty`)
  const declared = new Set(declaredLabels(taxonomy).map((l) => l.name))
  for (const label of input.labels ?? []) {
    if (!declared.has(label)) problems.push(`labels: "${label}" is not declared in labels.yml`)
  }
  return problems
}

/** Validate, scrub and render. Pure. Returns problems, or the issue to create. */
export const prepareIssue = (
  taxonomy: Taxonomy,
  forms: Readonly<Record<IssueKind, IssueForm>>,
  input: IssueInput,
  agentNames: readonly string[]
): { readonly problems: readonly string[] } | { readonly issue: PreparedIssue } => {
  if (!(ISSUE_KINDS as readonly string[]).includes(input.kind))
    return { problems: [`kind: "${input.kind}" is not one of ${ISSUE_KINDS.join(', ')}`] }
  const kind = input.kind as IssueKind
  const form = forms[kind]
  const problems = validateInput(taxonomy, form, input)
  if (problems.length > 0) return { problems }
  const body = renderIssueBody(form, input.fields)
  const leaks = [
    ...publicFindings(input.title, agentNames).map((f) => `title ${f}`),
    ...publicFindings(body, agentNames).map((f) => `body ${f}`),
  ]
  if (leaks.length > 0) return { problems: leaks }
  const axisLabels = Object.entries(AXIS_FIELDS).flatMap(([id, axis]) => {
    const value = text(input.fields[id])
    return value === '' ? [] : [`${axis}:${value}`]
  })
  const type = form.type ?? 'Task'
  const ready = input.status === 'ready'
  const labels = [
    ...new Set([
      ...(ready ? form.labels.filter((l) => !l.startsWith('status:')) : form.labels),
      ...(ready ? ['status:ready'] : []),
      ...axisLabels,
      'source:agent',
      ...(input.labels ?? []),
    ]),
  ]
  return {
    issue: { kind, title: input.title.trim(), body, type, labels },
  }
}

export interface DuplicateMatch {
  readonly number: number
  readonly title: string
  readonly state: string
  readonly url: string
}

/** The search query for duplicates: the crash signature when there is one, else the title. */
export const duplicateQuery = (title: string): string => {
  const sig = /\[sig:([0-9a-f]{8})\]/.exec(title)
  if (sig !== null) return `"sig:${sig[1]}" in:title`
  return `${title.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim()} in:title`
}

export const findDuplicates = (
  gh: GhRunner,
  repo: string,
  title: string
): Effect.Effect<readonly DuplicateMatch[], GhError> =>
  ghJson<readonly DuplicateMatch[]>(gh, [
    'issue',
    'list',
    '--repo',
    repo,
    '--state',
    'all',
    '--search',
    duplicateQuery(title),
    '--limit',
    '10',
    '--json',
    'number,title,state,url',
  ])

/**
 * How a search hit relates to the report being filed. Pure.
 *
 *   signature       both titles carry the same `[sig:<8 hex>]` crash signature
 *   near-identical  the titles are equal once case, punctuation and the
 *                   signature are dropped, or their word sets overlap by a
 *                   Jaccard index of at least {@link NEAR_IDENTICAL_JACCARD}
 *   unrelated       anything else, however many words they share
 *
 * The tracker's search is a recall tool: it returns any issue sharing a few
 * words. "Regression", "harness" or a version number is enough for a hit. This
 * is the precision half.
 */
export type MatchClass = 'signature' | 'near-identical' | 'unrelated'

/** Word-set overlap at or above which two titles are the same title reworded. */
export const NEAR_IDENTICAL_JACCARD = 0.9

const SIGNATURE = /\[sig:([0-9a-f]{8})\]/

/** A title reduced to lowercase words: no signature, no punctuation. Pure. */
export const normaliseTitle = (title: string): string =>
  title
    .replace(SIGNATURE, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const wordSet = (title: string): ReadonlySet<string> =>
  new Set(
    normaliseTitle(title)
      .split(' ')
      .filter((word) => word !== '')
  )

/** Classify one search hit against the new report's title. Pure. */
export const classifyMatch = (newTitle: string, candidateTitle: string): MatchClass => {
  const ours = SIGNATURE.exec(newTitle)?.[1]
  if (ours !== undefined && ours === SIGNATURE.exec(candidateTitle)?.[1]) return 'signature'
  const a = normaliseTitle(newTitle)
  if (a !== '' && a === normaliseTitle(candidateTitle)) return 'near-identical'
  const left = wordSet(newTitle)
  const right = wordSet(candidateTitle)
  const shared = [...left].filter((word) => right.has(word)).length
  const union = new Set([...left, ...right]).size
  return union > 0 && shared / union >= NEAR_IDENTICAL_JACCARD ? 'near-identical' : 'unrelated'
}

export interface ClassifiedMatch {
  readonly match: DuplicateMatch
  readonly classification: MatchClass
}

/** What to do with the report, before any write. Pure. */
export type DuplicatePlan =
  | { readonly kind: 'create'; readonly reason: string; readonly related?: ClassifiedMatch }
  | { readonly kind: 'comment'; readonly on: ClassifiedMatch; readonly reason: string }
  | { readonly kind: 'suggest-comment'; readonly on: ClassifiedMatch; readonly reason: string }
  | { readonly kind: 'refuse'; readonly reason: string }

export interface DedupeOptions {
  readonly apply: boolean
  readonly forceNew: boolean
  /** `--comment-on <N>`: the one open match the report may be posted on. */
  readonly commentOn?: number
}

const isOpen = (match: DuplicateMatch): boolean => match.state.toUpperCase() === 'OPEN'

const quoted = (c: ClassifiedMatch): string => `#${c.match.number} "${c.match.title}"`

/**
 * The dedupe rule. Pure.
 *
 * - `--comment-on N` posts on N, and only when N is one of the OPEN hits;
 *   naming anything else is refused rather than guessed at.
 * - `--new` files a new issue, whatever matched.
 * - A SIGNATURE match is the one strong evidence: the dry run says the report
 *   belongs on that issue as a comment, and how to post it there. `--apply`
 *   alone still files a new issue: a comment is never posted by inference.
 * - A NEAR-IDENTICAL match is reported, never commented on.
 * - Anything else is unrelated, and a new issue is filed.
 */
export const planDuplicate = (
  title: string,
  matches: readonly DuplicateMatch[],
  options: DedupeOptions
): DuplicatePlan => {
  const open = matches
    .filter(isOpen)
    .map((match) => ({ match, classification: classifyMatch(title, match.title) }))
  if (options.commentOn !== undefined) {
    const target = open.find((c) => c.match.number === options.commentOn)
    if (target === undefined)
      return {
        kind: 'refuse',
        reason:
          `--comment-on ${options.commentOn}: not an OPEN match of this report's search ` +
          `(open matches: ${open.map((c) => `#${c.match.number}`).join(', ') || 'none'}). Nothing written.`,
      }
    return {
      kind: 'comment',
      on: target,
      reason: `--comment-on ${options.commentOn} names it (${target.classification} match)`,
    }
  }
  if (options.forceNew) return { kind: 'create', reason: '--new: filed separately' }
  const signature = open.find((c) => c.classification === 'signature')
  if (signature !== undefined)
    return {
      kind: 'suggest-comment',
      on: signature,
      reason:
        `same crash signature as open ${quoted(signature)}: this report belongs there as a ` +
        `comment. Post it with --apply --comment-on ${signature.match.number}; ` +
        `--apply alone files a NEW issue.`,
    }
  const near = open.find((c) => c.classification === 'near-identical')
  if (near !== undefined)
    return {
      kind: 'create',
      related: near,
      reason:
        `near-identical title to open ${quoted(near)}, reported and not commented on. ` +
        `If it is the same problem, re-run with --apply --comment-on ${near.match.number}.`,
    }
  return {
    kind: 'create',
    reason:
      open.length === 0
        ? 'no open match'
        : `open search hits share only words, not the problem: ${open.map(quoted).join(', ')}`,
  }
}

export type FileOutcome =
  | { readonly action: 'would-create' | 'created'; readonly url?: string; readonly reason: string }
  | {
      readonly action: 'would-comment' | 'commented' | 'already-commented'
      readonly on: DuplicateMatch
      readonly reason: string
    }
  | { readonly action: 'refused'; readonly reason: string }

/** The comment an open duplicate receives. Pure. */
export const duplicateComment = (body: string): string =>
  `Another report of the same problem:\n\n${body}`

/** `gh` argv for the create call: one POST carrying the Type and the labels. Pure. */
export const createArgs = (repo: string, issue: PreparedIssue): readonly string[] => [
  'api',
  '--method',
  'POST',
  `repos/${repo}/issues`,
  '-f',
  `title=${issue.title}`,
  '-f',
  `body=${issue.body}`,
  '-f',
  `type=${issue.type}`,
  ...issue.labels.flatMap((label) => ['-f', `labels[]=${label}`]),
  '--jq',
  '.html_url',
]

export const fileIssue = (
  gh: GhRunner,
  repo: string,
  issue: PreparedIssue,
  options: DedupeOptions
): Effect.Effect<
  { readonly outcome: FileOutcome; readonly matches: readonly DuplicateMatch[] },
  GhError
> =>
  Effect.gen(function* () {
    const matches = yield* findDuplicates(gh, repo, issue.title)
    const plan = planDuplicate(issue.title, matches, options)
    if (plan.kind === 'refuse')
      return { outcome: { action: 'refused', reason: plan.reason }, matches }
    if (plan.kind === 'comment' || plan.kind === 'suggest-comment') {
      const on = plan.on.match
      const text = duplicateComment(issue.body)
      if (isAlreadyPosted(yield* githubCommentBodies(gh, repo, on.number), text))
        return { outcome: { action: 'already-commented', on, reason: plan.reason }, matches }
      if (plan.kind === 'comment' && options.apply) {
        yield* ghOk(gh, [
          'issue',
          'comment',
          String(on.number),
          '--repo',
          repo,
          '--body',
          withCommentMarker(text),
        ])
        return { outcome: { action: 'commented', on, reason: plan.reason }, matches }
      }
      if (!options.apply)
        return { outcome: { action: 'would-comment', on, reason: plan.reason }, matches }
    }
    if (!options.apply) return { outcome: { action: 'would-create', reason: plan.reason }, matches }
    const url = (yield* ghOk(gh, createArgs(repo, issue))).trim()
    return { outcome: { action: 'created', url, reason: plan.reason }, matches }
  })

export interface PreparedComment {
  readonly number: number
  readonly body: string
}

/** Scrub a free-text comment for issue `number`. Pure. Returns problems, or the text to post. */
export const prepareComment = (
  number: string | undefined,
  content: string,
  agentNames: readonly string[]
): { readonly problems: readonly string[] } | { readonly comment: PreparedComment } => {
  const problems: string[] = []
  if (number === undefined || !/^[1-9]\d*$/.test(number))
    problems.push('--comment: pass the issue number (a positive integer)')
  const body = content.trim()
  if (body === '') problems.push('--body-file: the comment is empty')
  problems.push(...publicFindings(body, agentNames).map((f) => `comment ${f}`))
  if (problems.length > 0) return { problems }
  return { comment: { number: Number(number), body } }
}

/** `gh` argv for posting a comment: its text, then its hidden marker. Pure. */
export const commentArgs = (repo: string, comment: PreparedComment): readonly string[] => [
  'issue',
  'comment',
  String(comment.number),
  '--repo',
  repo,
  '--body',
  withCommentMarker(comment.body),
]

export type CommentOutcome = 'would-comment' | 'commented' | 'already-posted'

/** Post a prepared comment unless the issue already holds it; a dry run writes nothing. */
export const postComment = (
  gh: GhRunner,
  repo: string,
  comment: PreparedComment,
  options: { readonly apply: boolean }
): Effect.Effect<CommentOutcome, GhError> =>
  Effect.gen(function* () {
    if (isAlreadyPosted(yield* githubCommentBodies(gh, repo, comment.number), comment.body))
      return 'already-posted' as const
    if (!options.apply) return 'would-comment' as const
    yield* ghOk(gh, commentArgs(repo, comment))
    return 'commented' as const
  })

/** The last line of a filing run: what was, or would be, written. Pure. */
export const outcomeLine = (outcome: FileOutcome): string => {
  switch (outcome.action) {
    case 'refused':
      return `Refused: ${outcome.reason}`
    case 'already-commented':
      return `Open #${outcome.on.number} "${outcome.on.title}" already holds this report as a comment: nothing written (pass --new to file separately)`
    case 'commented':
      return `Commented on open #${outcome.on.number} "${outcome.on.title}"`
    case 'would-comment':
      return `Dry run: nothing written. This report belongs as a COMMENT on open #${outcome.on.number} "${outcome.on.title}", not a new issue: re-run with --apply --comment-on ${outcome.on.number}.`
    case 'created':
      return `Created ${outcome.url ?? ''}`
    case 'would-create':
      return 'Dry run: nothing written. Re-run with --apply to create a NEW issue.'
  }
}

const fail = (message: string, code = 1): never => {
  printStderr(message)
  process.exit(code)
}

const valueOf = (args: readonly string[], flag: string): string | undefined => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}

const refuseOtherTracker = (args: readonly string[], field?: string): void => {
  const problem = trackerProblem(
    args.includes('--tracker') ? (valueOf(args, '--tracker') ?? '') : undefined,
    field
  )
  if (problem !== null) fail(`Error: ${problem}`)
}

const runCommentMode = async (args: readonly string[]): Promise<void> => {
  refuseOtherTracker(args)
  const bodyPath = valueOf(args, '--body-file')
  if (bodyPath === undefined) fail('Error: comment mode needs --body-file <comment.md>')
  const prepared = prepareComment(
    valueOf(args, '--comment'),
    readFileSync(bodyPath as string, 'utf-8'),
    loadAgentNames()
  )
  if ('problems' in prepared)
    fail(`Error: the comment was not posted:\n  ${prepared.problems.join('\n  ')}`)
  const comment = 'comment' in prepared ? prepared.comment : (undefined as never)
  const apply = args.includes('--apply')
  const result = await Effect.runPromise(
    Effect.result(postComment(liveGh, loadTaxonomy().repository, comment, { apply }))
  )
  if (result._tag === 'Failure') fail(`Error: ${result.failure.message}`)
  console.log(`Comment on #${comment.number}:\n\n${comment.body}\n`)
  console.log(
    result._tag === 'Success' && result.success === 'commented'
      ? `Commented on #${comment.number}`
      : result._tag === 'Success' && result.success === 'already-posted'
        ? `Comment already posted on #${comment.number}: nothing written`
        : 'Dry run: nothing written. Re-run with --apply.'
  )
}

if (import.meta.main && process.argv.includes('--comment')) {
  await runCommentMode(process.argv.slice(2))
} else if (import.meta.main) {
  const args = process.argv.slice(2)
  if (valueOf(args, '--kind') === 'security') fail(SECURITY_REFUSAL, 2)
  const inputPath = valueOf(args, '--input')
  if (inputPath === undefined)
    fail('Error: pass --input <issue.json> (see the header of this script)')
  const input = JSON.parse(readFileSync(inputPath as string, 'utf-8')) as IssueInput
  if (input.kind === 'security') fail(SECURITY_REFUSAL, 2)
  refuseOtherTracker(args, input.tracker)
  const status = resolveStatus(valueOf(args, '--status'), input.status)
  if ('problem' in status) fail(`Error: ${status.problem}`)
  const taxonomy = loadTaxonomy()
  const prepared = prepareIssue(
    taxonomy,
    loadForms(),
    { ...input, ...('status' in status ? { status: status.status } : {}) },
    loadAgentNames()
  )
  if ('problems' in prepared)
    fail(`Error: the issue was not filed:\n  ${prepared.problems.join('\n  ')}`)
  const issue = 'issue' in prepared ? prepared.issue : (undefined as never)
  const commentOnRaw = valueOf(args, '--comment-on')
  if (commentOnRaw !== undefined && !/^[1-9]\d*$/.test(commentOnRaw))
    fail('Error: --comment-on: pass the issue number (a positive integer)')
  if (commentOnRaw !== undefined && args.includes('--new'))
    fail('Error: --comment-on and --new contradict each other: pick one')
  const options: DedupeOptions = {
    apply: args.includes('--apply'),
    forceNew: args.includes('--new'),
    ...(commentOnRaw === undefined ? {} : { commentOn: Number(commentOnRaw) }),
  }
  const result = await Effect.runPromise(
    Effect.result(fileIssue(liveGh, taxonomy.repository, issue, options))
  )
  if (result._tag === 'Failure') fail(`Error: ${result.failure.message}`)
  if (result._tag === 'Success') {
    const { outcome, matches } = result.success
    for (const m of matches)
      console.log(
        `  search hit: #${m.number} [${m.state}] ${m.title} — ${classifyMatch(issue.title, m.title)}`
      )
    console.log(`Type: ${issue.type}   Labels: ${issue.labels.join(', ')}`)
    console.log(`Title: ${issue.title}\n\n${issue.body}`)
    console.log(`Dedupe: ${outcome.reason}`)
    if (outcome.action === 'refused') fail(`Error: ${outcome.reason}`)
    else console.log(outcomeLine(outcome))
  }
}
