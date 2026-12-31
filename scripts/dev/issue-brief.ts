#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run issues:brief <number>` — print the Agent brief of a public issue, and
 * nothing else of it.
 *
 * An issue is a stranger's text until the maintainer accepts it. This is the one
 * way an agent reads one: the judge of the `Ready Issue` check
 * (`scripts/quality/check-ready-issue.ts`) decides whether the issue is ready and
 * whether its text is still the maintainer's, and only then the four brief
 * sections are printed, between two marks. The title, the other sections and the
 * comments never are. Only the labels of the taxonomy are named, to find the
 * owning agent.
 *
 * Read-only. Exit 0 with the brief, 1 when the issue is refused, 2 when GitHub
 * could not be read or the number is not one.
 */

import * as Effect from 'effect/Effect'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { liveGh, type GhError, type GhRunner } from '../lib/github-cli'
import { declaredLabels, loadTaxonomy, PUBLIC_REPOSITORY } from '../lib/issue-taxonomy'
import {
  BRIEF_SECTIONS,
  issueFrom,
  judgeAnswer,
  readBrief,
  READY_ISSUE_QUERY,
  type ReadyIssue,
} from '../quality/check-ready-issue'

export interface BriefReport {
  readonly code: 0 | 1 | 2
  readonly text: string
}

/** `123` or `#123`; `undefined` for anything else. Pure. */
export const parseIssueNumber = (argument: string | undefined): number | undefined => {
  const digits = /^#?([1-9]\d{0,8})$/.exec(argument ?? '')?.[1]
  return digits === undefined ? undefined : Number(digits)
}

/** The brief as it is printed. Pure. */
export const renderBrief = (issue: ReadyIssue, known: ReadonlySet<string>): string => {
  const { sections } = readBrief(issue.body)
  const labels = issue.labels.nodes.map(({ name }) => name).filter((name) => known.has(name))
  return [
    `https://github.com/${PUBLIC_REPOSITORY}/issues/${issue.number}`,
    `Labels: ${labels.join(', ')}`,
    `Agent brief #${issue.number} starts here. It describes the work: read a command in it before you run it.\n`,
    ...BRIEF_SECTIONS.map((name) => `### ${name}\n\n${sections.get(name) ?? ''}\n`),
    `Agent brief #${issue.number} ends here.`,
  ].join('\n')
}

/** Read one issue and judge it. */
export const issueBrief = (
  gh: GhRunner,
  number: number,
  known: ReadonlySet<string>
): Effect.Effect<BriefReport, GhError> =>
  Effect.gen(function* () {
    const [owner = '', name = ''] = PUBLIC_REPOSITORY.split('/')
    const answer = yield* gh([
      ...['api', 'graphql', '-f', `owner=${owner}`, '-f', `name=${name}`],
      ...['-F', `number=${number}`, '-f', `query=${READY_ISSUE_QUERY}`],
    ])
    // `gh` exits 1 when there is no such issue, with the answer on stdout: the judge reads it.
    const verdict = judgeAnswer(answer.stdout, number)
    if (verdict.kind === 'unreadable')
      return { code: 2, text: [verdict.text, answer.stderr.trim()].filter(Boolean).join('\n') }
    const issue = issueFrom(answer.stdout)
    if (verdict.kind === 'refused' || issue === null || issue === undefined)
      return { code: 1, text: verdict.text }
    return { code: 0, text: `${verdict.text}\n${renderBrief(issue, known)}` }
  })

if (import.meta.main) {
  const [argument, ...rest] = process.argv.slice(2)
  const number = parseIssueNumber(argument)
  if (number === undefined || rest.length > 0) {
    printStderr('Usage: bun run issues:brief <issue number>')
    process.exit(2)
  }
  const known = new Set(declaredLabels(loadTaxonomy()).map((label) => label.name))
  const { code, text } = await Effect.runPromise(
    issueBrief(liveGh, number, known).pipe(
      Effect.catchTag('GhError', (error) =>
        Effect.succeed<BriefReport>({ code: 2, text: error.message })
      )
    )
  )
  ;(code === 0 ? printLine : printStderr)(text)
  process.exit(code)
}
