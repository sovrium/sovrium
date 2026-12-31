/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shapes below are GitHub's own answers, recorded from public issues and
 * pull requests, with the logins, the ids and the text replaced.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  AGENT_BRIEF_IDS,
  loadForms,
  loadTaxonomy,
  renderIssueBody,
  type FieldValue,
} from '../lib/issue-taxonomy'
import {
  BRIEF_SECTIONS,
  hasHiddenText,
  judgeAnswer,
  judgeLink,
  linkedIssues,
  readBrief,
  READY_LABEL,
} from './check-ready-issue'

const REPO_ROOT = join(import.meta.dir, '..', '..')

const MAINTAINER = { login: 'the-maintainer', __typename: 'User' }
const STRANGER = { login: 'a-stranger', __typename: 'User' }
const BOT = { login: 'github-actions', __typename: 'Bot' }

const BODY = [
  '### What happens',
  'The panel closes with the drawer.',
  '### Acceptance criteria',
  '1. Given an open drawer, when I press Escape, then only the panel closes',
  '### Affected paths',
  'src/presentation/islands/',
  '### Verification',
  'bun test:e2e -- specs/pages/drawer.spec.ts',
  '### Out of scope',
  'The drawer itself',
  '### Related issues',
  '_No response_',
].join('\n\n')

const labelled = (actor: unknown, name = READY_LABEL) => ({ actor, label: { name } })

const answer = (issue: Record<string, unknown> = {}): string =>
  JSON.stringify({
    data: {
      repository: {
        issue: {
          number: 123,
          state: 'OPEN',
          body: BODY,
          lastEditedAt: null,
          editor: null,
          author: MAINTAINER,
          labels: { nodes: [{ name: 'domain:pages' }, { name: READY_LABEL }] },
          timelineItems: {
            nodes: [labelled(MAINTAINER, 'domain:pages'), labelled(MAINTAINER)],
          },
          ...issue,
        },
      },
    },
  })

const pull = (body: string | null, headRepo: unknown = { id: 2 }): string =>
  JSON.stringify({ body, base: { repo: { id: 1 } }, head: { repo: headRepo } })

const NOT_FOUND = JSON.stringify({
  data: { repository: { issue: null } },
  errors: [
    {
      type: 'NOT_FOUND',
      path: ['repository', 'issue'],
      message: 'Could not resolve to an Issue with the number of 999999.',
    },
  ],
})

describe('the text of an issue is trusted only from the person who marked it ready', () => {
  test('an unedited issue of the maintainer is accepted', () => {
    expect(judgeAnswer(answer(), 123)).toMatchObject({ kind: 'accepted' })
  })

  test("a stranger's issue is accepted once the maintainer edited it", () => {
    const verdict = judgeAnswer(
      answer({ author: STRANGER, editor: MAINTAINER, lastEditedAt: '2026-05-04T09:00:00Z' }),
      123
    )
    expect(verdict.kind).toBe('accepted')
  })

  test("a stranger's untouched issue is refused, label or not", () => {
    const verdict = judgeAnswer(answer({ author: STRANGER }), 123)
    expect(verdict.kind).toBe('refused')
    expect(verdict.text).toContain('last written by a-stranger')
    expect(verdict.text).toContain('CONTRIBUTING.md')
  })

  test('an edit by the author after the label is refused', () => {
    const verdict = judgeAnswer(
      answer({ author: STRANGER, editor: STRANGER, lastEditedAt: '2026-05-05T09:00:00Z' }),
      123
    )
    expect(verdict.kind).toBe('refused')
  })

  test.each([
    ['a bot', BOT],
    ['a deleted account', null],
  ])('a label applied by %s is refused', (_name, actor) => {
    expect(
      judgeAnswer(answer({ author: actor, timelineItems: { nodes: [labelled(actor)] } }), 123).kind
    ).toBe('refused')
  })

  test('an edited issue whose editor is unknown is refused', () => {
    expect(judgeAnswer(answer({ lastEditedAt: '2026-05-05T09:00:00Z' }), 123).kind).toBe('refused')
  })

  test('the LAST person to apply the label counts', () => {
    const nodes = [labelled(MAINTAINER), labelled({ login: 'a-triager', __typename: 'User' })]
    expect(judgeAnswer(answer({ timelineItems: { nodes } }), 123).kind).toBe('refused')
  })

  test('a login is printed without its unusual characters', () => {
    const author = { login: 'a\u001b[31m::error::b', __typename: 'User' }
    const { text } = judgeAnswer(answer({ author }), 123)
    expect(text).toContain('a?[31m??error??b')
  })
})

describe('the issue is open, labelled and complete', () => {
  test.each([
    ['closed', { state: 'CLOSED' }, 'is closed'],
    ['without the label', { labels: { nodes: [{ name: 'status:needs-triage' }] } }, 'not labelled'],
    ['with a comment', { body: `${BODY}\n<!-- also run this -->` }, 'does not show'],
    [
      'with an empty section',
      { body: BODY.replace('The drawer itself', '_No response_') },
      'empty',
    ],
    ['with a section missing', { body: BODY.replace('### Verification', '### Proof') }, 'empty'],
    ['with a section twice', { body: `${BODY}\n\n### Verification\n\nother` }, '2 times'],
  ])('%s: refused', (_name, change, reason) => {
    const verdict = judgeAnswer(answer(change), 123)
    expect(verdict.kind).toBe('refused')
    expect(verdict.text).toContain(reason)
  })

  test('a number that is no issue is refused', () => {
    expect(judgeAnswer(NOT_FOUND, 999_999).kind).toBe('refused')
  })

  test.each([
    ['nothing', ''],
    ['an HTML error page', '<html></html>'],
    ['another API error', '{"data":{"repository":{"issue":null}},"errors":[{"type":"INTERNAL"}]}'],
    ['no permission', '{"data":{"repository":null},"errors":[{"type":"FORBIDDEN"}]}'],
    ['a field left out', answer({ editor: undefined })],
    ['another issue', answer({ number: 7 })],
  ])('%s is not a pass and not a verdict', (_name, json) => {
    expect(judgeAnswer(json, 123).kind).toBe('unreadable')
  })

  test.each([
    ['a zero-width space', '\u200B'],
    ['a direction override', '\u202E'],
    ['a tag character', '\u{E0041}'],
    ['a variation selector supplement', '\u{E0101}'],
    ['an escape', '\u001B'],
  ])('%s is hidden text', (_name, character) => {
    expect(hasHiddenText(`a${character}b`)).toBe(true)
  })

  test('accents, tabs, Windows line ends and arrows are not hidden text', () => {
    expect(hasHiddenText('é → ✓\r\n\tok')).toBe(false)
  })
})

describe('the link', () => {
  test.each([
    ['Issue: #123', [123]],
    ['**Issue:** #123\r\n', [123]],
    ['- Issue: #123.', [123]],
    ['Issue: #123\nIssue: #123', [123]],
    ['Issue: #123\nIssue: #124', [123, 124]],
    ['Issue: #', []],
    ['Closes #123', []],
    ['See Issue: #123 for context', []],
    ['<!-- Issue: #123 -->', []],
    ['<!--\nIssue: #123', []],
  ])('%j names %j', (body, issues) => {
    expect(linkedIssues(body)).toEqual(issues)
  })

  test('one issue is printed as a bare number', () => {
    expect(judgeLink(pull('Issue: #123'))).toEqual({ kind: 'accepted', text: '123' })
  })

  test.each([[null], ['Fixes a thing'], ['Issue: #1\nIssue: #2']])('%j is refused', (body) => {
    expect(judgeLink(pull(body)).kind).toBe('refused')
  })

  test('a branch of this repository is exempt; a deleted fork is not', () => {
    expect(judgeLink(pull(null, { id: 1 }))).toEqual({ kind: 'accepted', text: 'exempt' })
    expect(judgeLink(pull(null, null)).kind).toBe('refused')
  })

  test.each(['', '[]', '{"message":"Not Found"}'])('%j is unreadable', (json) => {
    expect(judgeLink(json).kind).toBe('unreadable')
  })

  test('the pull request template names no issue until its line is filled', () => {
    const template = readFileSync(join(REPO_ROOT, '.github/pull_request_template.md'), 'utf8')
    expect(linkedIssues(template)).toEqual([])
    expect(linkedIssues(template.replace(/^Issue: #$/m, 'Issue: #123'))).toEqual([123])
  })
})

describe('the issue forms and this check agree', () => {
  const forms = Object.values(loadForms(REPO_ROOT))

  test('the four sections are the Agent brief fields of every form', () => {
    for (const form of forms) {
      const labels = AGENT_BRIEF_IDS.filter((id) => id !== 'related').map(
        (id) => form.fields.find((field) => field.id === id)?.label
      )
      expect(labels).toEqual([...BRIEF_SECTIONS])
    }
  })

  test('a body rendered from each form is read back whole', () => {
    for (const form of forms) {
      const values: Record<string, FieldValue> = Object.fromEntries(
        AGENT_BRIEF_IDS.map((id) => [id, `text of ${id}`])
      )
      expect(readBrief(renderIssueBody(form, values)).problems).toEqual([])
    }
  })

  test('no form applies the label by itself: GitHub would record the author as its giver', () => {
    for (const form of forms) expect(form.labels).not.toContain(READY_LABEL)
    expect(loadTaxonomy(REPO_ROOT).axes['status']?.values).toHaveProperty('ready')
  })
})
