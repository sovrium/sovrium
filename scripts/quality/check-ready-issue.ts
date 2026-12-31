#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Ready Issue — a pull request executes one issue the maintainer accepted, and
 * the brief it executes is text the maintainer wrote or last edited.
 *
 * WHY THE LABEL IS NOT ENOUGH
 *   An agent acts on the text of an issue, and anyone can write an issue. The
 *   `status:ready` label says the maintainer accepted a text. The author can
 *   still edit that text afterwards, and the label stays. So the rule compares
 *   two people GitHub names: whoever LAST WROTE the issue body, and whoever LAST
 *   APPLIED the label. They must be the same user, so no maintainer is named
 *   here, and an edit by anyone else after the label turns the issue back into a
 *   proposal. That the labeller is the maintainer is held where the label is
 *   applied: the `ready` job of `.github/workflows/issue-triage.yml` removes it
 *   when the account has no admin permission on the repository.
 *
 *   To accept an issue someone else wrote, the maintainer therefore edits its
 *   body (completing the Agent brief is such an edit), then applies the label.
 *
 * WHAT IT CANNOT HOLD
 *   - It reads the issue once, when it runs. An edit made later is seen by the
 *     next run, or by `bun run issues:brief <number>`, which reads it live.
 *   - It cannot tell a careful edit from a careless one: an edit accepts the
 *     whole body, so the maintainer reads the raw text, not the rendered page.
 *     Comments and invisible characters are refused; other ways to hide text
 *     in Markdown (a long image description, a collapsed block) are not.
 *   - It does not ask which permission the labeller has. If the `ready` job did
 *     not run, an account with the triage role passes for its own issue.
 *   - It does not judge whether the change does what the brief asks.
 *   - A pull request that edits `.github/workflows/**` runs its own version of
 *     the workflow, this check included.
 *
 *   bun scripts/quality/check-ready-issue.ts --link <pull-request.json>
 *       prints the number of the linked issue, or `exempt` when the branch is in
 *       this repository: only someone with write permission can create one
 *   bun scripts/quality/check-ready-issue.ts --issue <graphql.json> --number <n>
 *       judges the answer to {@link READY_ISSUE_QUERY}
 *   bun scripts/quality/check-ready-issue.ts --query
 *       prints that query
 *
 * Exit 0 accepted, 1 refused, 2 nothing readable: never a pass.
 *
 * The `Ready Issue` job of `.github/workflows/guards.yml` runs the BASE branch's
 * copy of this file, before anything is installed, so it imports nothing but
 * `node:` built-ins. `scripts/dev/issue-brief.ts` reuses the same judge.
 */

import { readFileSync } from 'node:fs'

export const READY_LABEL = 'status:ready'

/** The four Agent brief sections, as the issue forms label them (a unit test holds the two equal). */
export const BRIEF_SECTIONS = [
  'Acceptance criteria',
  'Affected paths',
  'Verification',
  'Out of scope',
] as const

/** What GitHub writes for a form field left empty. */
const NO_RESPONSE = '_No response_'

const HOW = 'See "Four ways to contribute" in CONTRIBUTING.md.'

/** Everything the judge reads about an issue, in one call. */
export const READY_ISSUE_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      number state body lastEditedAt
      editor { login __typename }
      author { login __typename }
      labels(first: 100) { nodes { name } }
      timelineItems(itemTypes: [LABELED_EVENT], last: 100) {
        nodes { ...on LabeledEvent { actor { login __typename } label { name } } }
      }
    }
  }
}`

/** A GitHub account as GraphQL names it; `null` when the account is gone. */
interface Actor {
  readonly login: string
  readonly __typename: string
}

export interface ReadyIssue {
  readonly number: number
  readonly state: string
  readonly body: string
  readonly lastEditedAt: string | null
  readonly editor: Actor | null
  readonly author: Actor | null
  readonly labels: { readonly nodes: readonly { readonly name: string }[] }
  readonly timelineItems: {
    readonly nodes: readonly {
      readonly actor: Actor | null
      readonly label: { readonly name: string }
    }[]
  }
}

export type Verdict =
  | { readonly kind: 'accepted'; readonly text: string }
  | { readonly kind: 'refused'; readonly text: string }
  /** The input does not have the shape GitHub answers with. */
  | { readonly kind: 'unreadable'; readonly text: string }

const refused = (text: string): Verdict => ({ kind: 'refused', text: `${text} ${HOW}` })
const unreadable = (text: string): Verdict => ({ kind: 'unreadable', text })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// -----------------------------------------------------------------------------
// The link: which issue a pull request names
// -----------------------------------------------------------------------------

/** The issues a pull request body names on an `Issue: #123` line, comments ignored. Pure. */
export const linkedIssues = (body: string): readonly number[] => [
  ...new Set(
    [
      ...body
        .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
        .matchAll(/^[ \t]*(?:[-*][ \t]+)?\**Issue:\**[ \t]*#(\d{1,9})[ \t.]*\r?$/gim),
    ].map((match) => Number(match[1]))
  ),
]

/** The issue a pull request links, from `GET /repos/{owner}/{repo}/pulls/{n}`. Pure. */
export const judgeLink = (json: string): Verdict => {
  const pull = parseJson(json)
  if (!isRecord(pull) || !isRecord(pull['base']) || !isRecord(pull['head']) || !('body' in pull))
    return unreadable('Ready Issue: the pull request could not be read; nothing checked.')
  const { base, head, body } = pull
  const baseRepo = isRecord(base['repo']) ? base['repo']['id'] : undefined
  // A deleted fork answers `null`: a stranger's branch, never an exemption.
  const headRepo = isRecord(head['repo']) ? head['repo']['id'] : undefined
  if (typeof baseRepo === 'number' && headRepo === baseRepo)
    return { kind: 'accepted', text: 'exempt' }
  const issues = linkedIssues(typeof body === 'string' ? body : '')
  if (issues.length === 1) return { kind: 'accepted', text: String(issues[0]) }
  return refused(
    issues.length === 0
      ? 'Ready Issue: the description names no issue. Add a line "Issue: #123" with the issue this pull request carries out.'
      : `Ready Issue: the description names ${issues.length} issues (${issues.map((n) => `#${n}`).join(', ')}). A pull request carries out one.`
  )
}

// -----------------------------------------------------------------------------
// The brief: what an agent may act on
// -----------------------------------------------------------------------------

/**
 * Text a reader of the rendered issue does not see: a comment, or a character
 * with no width (zero-width, direction override, tag, other control). A joined
 * emoji is caught too: a brief needs none. Pure.
 */
export const hasHiddenText = (body: string): boolean =>
  body.includes('<!--') ||
  /[\p{Cf}\p{Co}\u{E0100}-\u{E01EF}]/u.test(body) ||
  // Every control character but tab, line feed and carriage return.
  /\p{Cc}/u.test(body.replace(/[\t\n\r]/g, ''))

/** The four sections of a body, or what is wrong with them. Pure. */
export const readBrief = (
  body: string
): { readonly sections: ReadonlyMap<string, string>; readonly problems: readonly string[] } => {
  const parts = body
    .replaceAll('\r\n', '\n')
    .split(/^### /m)
    .slice(1)
    .map((part) => {
      const end = part.indexOf('\n')
      return end === -1
        ? { heading: part.trim(), text: '' }
        : { heading: part.slice(0, end).trim(), text: part.slice(end + 1).trim() }
    })
  const sections = new Map<string, string>()
  const problems = BRIEF_SECTIONS.flatMap((name) => {
    const found = parts.filter((part) => part.heading === name)
    const text = found[0]?.text ?? ''
    if (found.length > 1) return [`"${name}" appears ${found.length} times`]
    if (text === '' || text === NO_RESPONSE) return [`"${name}" is empty`]
    sections.set(name, text)
    return []
  })
  return { sections, problems }
}

/** The issue inside a GraphQL answer; `null` when GitHub says there is none. Pure. */
export const issueFrom = (json: string): ReadyIssue | null | undefined => {
  const answer = parseJson(json)
  if (!isRecord(answer) || !isRecord(answer['data'])) return undefined
  const { repository } = answer['data']
  if (!isRecord(repository) || !('issue' in repository)) return undefined
  const { issue } = repository
  // `null` also comes with an error GitHub had while reading: only NOT_FOUND is an answer.
  if (issue === null) {
    const errors = Array.isArray(answer['errors']) ? answer['errors'] : []
    return errors.some((error) => isRecord(error) && error['type'] === 'NOT_FOUND')
      ? null
      : undefined
  }
  if (!isRecord(issue) || answer['errors'] !== undefined) return undefined
  const lists = [issue['labels'], issue['timelineItems']]
  const whole =
    typeof issue['number'] === 'number' &&
    typeof issue['state'] === 'string' &&
    typeof issue['body'] === 'string' &&
    ['lastEditedAt', 'editor', 'author'].every((key) => issue[key] !== undefined) &&
    lists.every((list) => isRecord(list) && Array.isArray(list['nodes']))
  return whole ? (issue as unknown as ReadyIssue) : undefined
}

/** A login is the only stranger's text this check prints. */
const nameOf = (actor: Actor | null): string =>
  actor === null ? 'an account that no longer exists' : actor.login.replace(/[^\w[\]-]/g, '?')

/** Whether an agent may act on this issue, for a pull request or a contributor. Pure. */
export const judgeIssue = (issue: ReadyIssue): Verdict => {
  const id = `Ready Issue: issue #${issue.number}`
  if (issue.state !== 'OPEN') return refused(`${id} is closed.`)
  if (!issue.labels.nodes.some((label) => label.name === READY_LABEL))
    return refused(`${id} is not labelled ${READY_LABEL}: the maintainer has not accepted it yet.`)

  const applied = issue.timelineItems.nodes.filter((event) => event.label?.name === READY_LABEL)
  const labeller = applied.at(-1)?.actor ?? null
  if (labeller === null || labeller.__typename !== 'User')
    return refused(`${id} was marked ready by ${nameOf(labeller)}, not by the maintainer.`)

  const writer = issue.lastEditedAt === null ? issue.author : issue.editor
  if (writer === null || writer.__typename !== 'User' || writer.login !== labeller.login)
    return refused(
      `${id}: its text was last written by ${nameOf(writer)}, not by the person who marked it ready. The maintainer reads it again, edits it and applies the label again.`
    )

  if (hasHiddenText(issue.body))
    return refused(`${id} holds text its page does not show (a comment or invisible characters).`)
  const { problems } = readBrief(issue.body)
  return problems.length === 0
    ? { kind: 'accepted', text: `${id} is ready, and its brief is the maintainer's text.` }
    : refused(`${id}: its Agent brief is not complete: ${problems.join('; ')}.`)
}

/** Judge the raw answer to {@link READY_ISSUE_QUERY} for one issue number. Pure. */
export const judgeAnswer = (json: string, number: number): Verdict => {
  const issue = issueFrom(json)
  if (issue === undefined || (issue !== null && issue.number !== number))
    return unreadable(`Ready Issue: GitHub's answer for #${number} could not be read; not checked.`)
  return issue === null
    ? refused(`Ready Issue: #${number} is not an issue of this repository.`)
    : judgeIssue(issue)
}

const EXIT: Readonly<Record<Verdict['kind'], number>> = { accepted: 0, refused: 1, unreadable: 2 }

if (import.meta.main) {
  const [mode, path, numberFlag, number] = process.argv.slice(2)
  if (mode === '--query' && path === undefined) {
    process.stdout.write(`${READY_ISSUE_QUERY}\n`)
    process.exit(0)
  }
  const verdict =
    mode === '--link' && path !== undefined && numberFlag === undefined
      ? judgeLink(readFileSync(path, 'utf8'))
      : mode === '--issue' && path !== undefined && numberFlag === '--number' && Number(number) > 0
        ? judgeAnswer(readFileSync(path, 'utf8'), Number(number))
        : unreadable(
            'Usage: check-ready-issue.ts --link <file> | --issue <file> --number <n> | --query'
          )
  ;(verdict.kind === 'accepted' ? process.stdout : process.stderr).write(`${verdict.text}\n`)
  process.exit(EXIT[verdict.kind])
}
