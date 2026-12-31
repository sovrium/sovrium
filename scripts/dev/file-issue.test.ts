/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { REPO_ROOT } from '../lib/drift/walk'
import { fakeGh } from '../lib/fake-gh'
import { withCommentMarker } from '../lib/issue-comments'
import { scrubFindings, secretFindings } from '../lib/issue-scrub'
import { loadForms, loadTaxonomy, trackerProblem } from '../lib/issue-taxonomy'
import {
  classifyMatch,
  commentArgs,
  createArgs,
  duplicateComment,
  duplicateQuery,
  fileIssue,
  resolveStatus,
  postComment,
  prepareComment,
  prepareIssue,
  SECURITY_REFUSAL,
  type IssueInput,
  type PreparedIssue,
} from './file-issue'

const taxonomy = loadTaxonomy()
const forms = loadForms()
const AGENTS = ['spec-implementer', 'release-manager']
/** Assembled: this file is in the tree the Public Content gate reads. */
const PRIVATE_HOST = ['git', 'zz-canary', 'com'].join('.')

const bug: IssueInput = {
  kind: 'bug',
  title: 'start: the server exits when a table has no fields',
  fields: {
    version: '0.40.0',
    'install-channel': 'Binary',
    database: 'SQLite',
    os: 'macOS 15',
    domain: 'tables',
    'bug-kind': 'crash-or-data-loss',
    steps: '1. sovrium start app.yaml',
    expected: 'The server starts.',
    actual: 'It exits with an internal error.',
    'acceptance-criteria':
      '1. Given a table with no fields, when the server starts, then it serves /api/health.',
    verification: 'sovrium start app.yaml, then curl /api/health answers 200.',
    'ai-drafted': true,
  },
}

const prepared = (input: IssueInput): PreparedIssue => {
  const result = prepareIssue(taxonomy, forms, input, AGENTS)
  if (!('issue' in result)) throw new Error(result.problems.join('\n'))
  return result.issue
}

const problems = (input: IssueInput): string => {
  const result = prepareIssue(taxonomy, forms, input, AGENTS)
  return 'problems' in result ? result.problems.join('\n') : ''
}

describe('prepareIssue', () => {
  test('a complete bug renders with its Type, kind, domain and source:agent', () => {
    const issue = prepared(bug)
    expect(issue.type).toBe('Bug')
    expect(issue.labels).toEqual([
      'status:needs-triage',
      'domain:tables',
      'bug:crash-or-data-loss',
      'source:agent',
    ])
    expect(issue.body).toContain('### Kind of bug\n\ncrash-or-data-loss')
    expect(issue.body).toContain('- [X] This report was drafted with an AI assistant')
  })

  test('security is refused, with the private advisory route', () => {
    expect(problems({ ...bug, kind: 'security' })).toContain('not one of')
    expect(SECURITY_REFUSAL).toContain('/security/advisories/new')
    expect(SECURITY_REFUSAL).toContain('security-advisories')
    expect(SECURITY_REFUSAL).toContain('"Desktop app:"')
  })

  test('an undeclared label is refused', () => {
    expect(problems({ ...bug, labels: ['wontfix'] })).toContain('"wontfix" is not declared')
  })

  test('an empty Agent brief is refused', () => {
    expect(problems({ ...bug, fields: { ...bug.fields, verification: '' } })).toContain(
      'fields.verification: an agent-filed issue needs a complete Agent brief'
    )
  })

  test('status ready, with the four brief fields written, replaces needs-triage', () => {
    const complete: IssueInput = {
      ...bug,
      status: 'ready',
      fields: {
        ...bug.fields,
        'affected-paths': 'The server start path.',
        'out-of-scope': 'Tables with fields.',
      },
    }
    const issue = prepared(complete)
    expect(issue.labels).toContain('status:ready')
    expect(issue.labels).not.toContain('status:needs-triage')
    expect(prepared({ ...complete, status: 'needs-triage' }).labels).toContain(
      'status:needs-triage'
    )
  })

  test('status ready with an empty brief field is refused, naming it', () => {
    const text = problems({
      ...bug,
      status: 'ready',
      fields: { ...bug.fields, 'affected-paths': 'The server start path.' },
    })
    expect(text).toContain('fields.out-of-scope: status ready needs the four brief fields')
    expect(text).not.toContain('fields.affected-paths')
  })

  test('the default status stays needs-triage, and only the two statuses are accepted', () => {
    expect(prepared(bug).labels).toContain('status:needs-triage')
    expect(resolveStatus(undefined, undefined)).toEqual({ status: 'needs-triage' })
    expect(resolveStatus('ready', 'ready')).toEqual({ status: 'ready' })
    expect(resolveStatus('ready', 'needs-triage')).toHaveProperty('problem')
    expect(problems({ ...bug, status: 'blocked' })).toContain('status "blocked" is not one of')
  })

  test('unknown fields, missing required answers and bad dropdown values are refused', () => {
    const text = problems({
      ...bug,
      fields: { ...bug.fields, steps: '', database: 'MySQL', colour: 'red' },
    })
    expect(text).toContain('fields.colour: not a field')
    expect(text).toContain('fields.steps: required')
    expect(text).toContain('"MySQL" is not one of')
  })

  test('the scrub refuses a private host, agent names and an unpublished advisory', () => {
    expect(problems({ ...bug, title: `start: crash seen on ${PRIVATE_HOST} today` })).toContain(
      'title line 1: private-host'
    )
    expect(
      problems({ ...bug, fields: { ...bug.fields, actual: 'spec-implementer saw it crash' } })
    ).toContain('names the agent "spec-implementer"')
    expect(
      problems({
        ...bug,
        fields: { ...bug.fields, actual: ['It is GHSA-', 'zzzz-2222-3333'].join('') },
      })
    ).toContain('advisory-id')
  })

  test('the scrub reads the body with the rules of the tree, and says where', () => {
    const text = problems({
      ...bug,
      fields: { ...bug.fields, actual: ['It exits in /Users/', 'jdupontel/app'].join('') },
    })
    expect(text).toMatch(/body line \d+: home-path/)
  })

  test('the scrub keeps every path and id a reader can follow in the tree', () => {
    const backlog =
      'Make `specs/tables/fields.spec.ts` (APP-TABLES-FIELDS-012) pass: US-TABLES-FIELDS, DEC-123, ' +
      'docs/architecture/issues.md, scripts/dev/e2e-run.ts, .claude/rules/layout.md, src/cli/index.ts'
    expect(scrubFindings(backlog, AGENTS)).toEqual([])
  })
})

describe('fileIssue', () => {
  const issue = prepared(bug)

  test('a dry run searches and writes nothing', async () => {
    const fake = fakeGh([[['issue', 'list'], '[]']])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', issue, { apply: false, forceNew: false })
    )
    expect(outcome.action).toBe('would-create')
    expect(fake.writes()).toEqual([])
  })

  test('an open match named by --comment-on receives the report as a comment', async () => {
    const match = { number: 41, title: issue.title, state: 'OPEN', url: 'u' }
    const fake = fakeGh([
      [['issue', 'list'], JSON.stringify([match])],
      [['api', 'repos/sovrium/sovrium/issues/41/comments?per_page=100'], '[[]]'],
    ])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', issue, {
        apply: true,
        forceNew: false,
        commentOn: 41,
      })
    )
    expect(outcome.action).toBe('commented')
    expect(fake.writes()).toHaveLength(1)
    expect(fake.writes()[0]?.slice(0, 3)).toEqual(['issue', 'comment', '41'])
    expect(fake.writes()[0]?.at(-1)).toBe(withCommentMarker(duplicateComment(issue.body)))
  })

  test('a re-run finds its comment on the open duplicate and writes nothing', async () => {
    const match = { number: 41, title: issue.title, state: 'OPEN', url: 'u' }
    const posted = JSON.stringify([[{ body: withCommentMarker(duplicateComment(issue.body)) }]])
    const fake = fakeGh([
      [['issue', 'list'], JSON.stringify([match])],
      [['api', 'repos/sovrium/sovrium/issues/41/comments?per_page=100'], posted],
    ])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', issue, {
        apply: true,
        forceNew: false,
        commentOn: 41,
      })
    )
    expect(outcome.action).toBe('already-commented')
    expect(fake.writes()).toEqual([])
  })

  test('a closed match does not stop a new issue, which carries its Type', async () => {
    const match = { number: 9, title: issue.title, state: 'CLOSED', url: 'u' }
    const fake = fakeGh([
      [['issue', 'list'], JSON.stringify([match])],
      [['api', '--method', 'POST'], 'https://github.com/sovrium/sovrium/issues/99\n'],
    ])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', issue, { apply: true, forceNew: false })
    )
    expect(outcome).toMatchObject({
      action: 'created',
      url: 'https://github.com/sovrium/sovrium/issues/99',
    })
    expect(fake.writes()[0]).toEqual([...createArgs('sovrium/sovrium', issue)])
    expect(createArgs('sovrium/sovrium', issue)).toContain('type=Bug')
    expect(createArgs('sovrium/sovrium', issue)).toContain('labels[]=source:agent')
  })

  // The search returns an open issue sharing a few words: the report must not
  // land on it.
  test('a hit sharing only generic words is unrelated: --apply creates, never comments', async () => {
    const unrelated = {
      number: 790,
      title: 'Lint: an early-return rule regression in the 0.41.0 harness',
      state: 'OPEN',
      url: 'u790',
    }
    const report = {
      ...issue,
      title: 'E2E harness: 0.41.0 regression piles up PostgreSQL databases',
    }
    expect(classifyMatch(report.title, unrelated.title)).toBe('unrelated')
    const fake = fakeGh([
      [['issue', 'list'], JSON.stringify([unrelated])],
      [['api', '--method', 'POST'], 'https://github.com/sovrium/sovrium/issues/100\n'],
    ])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', report, { apply: true, forceNew: false })
    )
    expect(outcome.action).toBe('created')
    expect(fake.writes()).toHaveLength(1)
    expect(fake.writes()[0]?.slice(0, 2)).toEqual(['api', '--method'])
  })

  test('a signature match is planned as a comment, naming the issue and its title', async () => {
    const report = { ...issue, title: 'start: TypeError on boot [sig:0a1b2c3d]' }
    const open = { number: 41, title: 'boot crash [sig:0a1b2c3d]', state: 'OPEN', url: 'u' }
    const fake = fakeGh([
      [['issue', 'list'], JSON.stringify([open])],
      [['api', 'repos/sovrium/sovrium/issues/41/comments?per_page=100'], '[[]]'],
    ])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', report, { apply: false, forceNew: false })
    )
    expect(outcome).toMatchObject({ action: 'would-comment', on: { number: 41 } })
    expect(outcome.reason).toContain('#41 "boot crash [sig:0a1b2c3d]"')
    expect(outcome.reason).toContain('--comment-on 41')
    expect(fake.writes()).toEqual([])
  })

  test('--apply without --comment-on never comments, even on a signature match', async () => {
    const report = { ...issue, title: 'start: TypeError on boot [sig:0a1b2c3d]' }
    const open = { number: 41, title: 'boot crash [sig:0a1b2c3d]', state: 'OPEN', url: 'u' }
    const fake = fakeGh([
      [['issue', 'list'], JSON.stringify([open])],
      [['api', 'repos/sovrium/sovrium/issues/41/comments?per_page=100'], '[[]]'],
      [['api', '--method', 'POST'], 'https://github.com/sovrium/sovrium/issues/101\n'],
    ])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', report, { apply: true, forceNew: false })
    )
    expect(outcome.action).toBe('created')
    expect(fake.writes().some((w) => w[0] === 'issue' && w[1] === 'comment')).toBe(false)
  })

  test('a near-identical title is reported, not commented on', async () => {
    const open = {
      number: 42,
      title: `${issue.title.toUpperCase()}!`,
      state: 'OPEN',
      url: 'u',
    }
    expect(classifyMatch(issue.title, open.title)).toBe('near-identical')
    const fake = fakeGh([[['issue', 'list'], JSON.stringify([open])]])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', issue, { apply: false, forceNew: false })
    )
    expect(outcome.action).toBe('would-create')
    expect(outcome.reason).toContain('near-identical')
    expect(outcome.reason).toContain('--comment-on 42')
  })

  test('--comment-on a number the search did not return as open is refused', async () => {
    const closed = { number: 9, title: issue.title, state: 'CLOSED', url: 'u' }
    const fake = fakeGh([[['issue', 'list'], JSON.stringify([closed])]])
    const { outcome } = await Effect.runPromise(
      fileIssue(fake.gh, 'sovrium/sovrium', issue, { apply: true, forceNew: false, commentOn: 9 })
    )
    expect(outcome.action).toBe('refused')
    expect(fake.writes()).toEqual([])
  })

  test('classifyMatch: signature, near-identical, unrelated', () => {
    expect(classifyMatch('a [sig:0a1b2c3d]', 'b [sig:0a1b2c3d]')).toBe('signature')
    expect(classifyMatch('a [sig:0a1b2c3d]', 'a [sig:ffffffff]')).toBe('near-identical')
    expect(classifyMatch('Tests: the hook times out', 'tests — the hook times out')).toBe(
      'near-identical'
    )
    expect(classifyMatch('regression in the harness', 'harness regression in lint rule')).toBe(
      'unrelated'
    )
    expect(classifyMatch('', '')).toBe('unrelated')
  })

  test('a crash signature is what the dedupe searches for', () => {
    expect(duplicateQuery('start: TypeError [sig:0a1b2c3d]')).toBe('"sig:0a1b2c3d" in:title')
    expect(duplicateQuery('a "quoted" title')).toBe('a quoted title in:title')
  })
})

const okComment = (number: string, content: string) => {
  const result = prepareComment(number, content, AGENTS)
  if (!('comment' in result)) throw new Error(result.problems.join('\n'))
  return result.comment
}
const refusedComment = (number: string | undefined, content: string): string => {
  const result = prepareComment(number, content, AGENTS)
  return 'problems' in result ? result.problems.join('\n') : ''
}

describe('comment mode', () => {
  test('posts exactly the given text, trimmed, with no prefix', () => {
    const comment = okComment('41', '\nSeen again while preparing v0.41.0.\n')
    expect(comment).toEqual({ number: 41, body: 'Seen again while preparing v0.41.0.' })
    expect(commentArgs('sovrium/sovrium', comment)).toEqual([
      'issue',
      'comment',
      '41',
      '--repo',
      'sovrium/sovrium',
      '--body',
      withCommentMarker('Seen again while preparing v0.41.0.'),
    ])
  })

  test('the same scrub refuses a private host and agent names, and keeps a spec path', () => {
    expect(refusedComment('41', `Still open at v0.41.0, see ${PRIVATE_HOST}.`)).toContain(
      'private-host'
    )
    expect(refusedComment('41', 'Reproduced by specs/tables/fields.spec.ts')).toBe('')
    expect(refusedComment('41', 'release-manager saw it again')).toContain(
      'names the agent "release-manager"'
    )
  })

  test('a missing or malformed issue number, or an empty body, is refused', () => {
    expect(refusedComment(undefined, 'text')).toContain('--comment: pass the issue number')
    expect(refusedComment('#41', 'text')).toContain('--comment: pass the issue number')
    expect(refusedComment('41', '  \n ')).toContain('the comment is empty')
  })

  const comments41 = ['api', 'repos/sovrium/sovrium/issues/41/comments?per_page=100']

  test('a dry run writes nothing; --apply posts one comment', async () => {
    const comment = okComment('41', 'Still open at v0.41.0.')
    const dry = fakeGh([[comments41, '[[]]']])
    expect(
      await Effect.runPromise(postComment(dry.gh, 'sovrium/sovrium', comment, { apply: false }))
    ).toBe('would-comment')
    expect(dry.writes()).toEqual([])
    const live = fakeGh([[comments41, '[[]]']])
    expect(
      await Effect.runPromise(postComment(live.gh, 'sovrium/sovrium', comment, { apply: true }))
    ).toBe('commented')
    expect(live.writes()).toEqual([[...commentArgs('sovrium/sovrium', comment)]])
  })

  test('the same text already on the issue is not posted again, marker or not', async () => {
    const comment = okComment('41', 'Still open at v0.41.0.')
    for (const body of [withCommentMarker(comment.body), '  Still open at v0.41.0.\r\n']) {
      const fake = fakeGh([[comments41, JSON.stringify([[{ body: 'other' }], [{ body }]])]])
      expect(
        await Effect.runPromise(postComment(fake.gh, 'sovrium/sovrium', comment, { apply: true }))
      ).toBe('already-posted')
      expect(fake.writes()).toEqual([])
    }
  })
})

/** Dry runs only, with no `gh` on the PATH: a refusal must come before any call. */
const run = async (...args: readonly string[]) => {
  const proc = Bun.spawn(['bun', 'run', 'scripts/dev/file-issue.ts', ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, PATH: dirname(process.execPath) },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  return { stderr, code }
}

describe('the one tracker', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-file-issue-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  test('github, or nothing, is accepted; any other name is refused', () => {
    expect(trackerProblem(undefined, undefined)).toBeNull()
    expect(trackerProblem('github', undefined)).toBeNull()
    expect(trackerProblem('github', 'github')).toBeNull()
    expect(trackerProblem('private')).toContain('the only tracker is the public one')
    expect(trackerProblem('github', 'private')).toContain('tracker "private"')
    expect(trackerProblem('')).toContain('tracker ""')
  })

  test('a flag naming another tracker stops the command, filing and commenting', async () => {
    const note = join(dir, 'note.md')
    writeFileSync(note, 'Seen again.')
    const input = join(dir, 'issue.json')
    writeFileSync(input, JSON.stringify(bug))
    for (const args of [
      ['--tracker', 'private', '--input', input],
      ['--tracker', 'private', '--comment', '41', '--body-file', note],
    ]) {
      const { stderr, code } = await run(...args)
      expect(stderr).toContain('tracker "private": the only tracker is the public one')
      expect(code).toBe(1)
    }
  }, 30_000)

  test('an input file naming another tracker stops the command', async () => {
    const input = join(dir, 'stale.json')
    writeFileSync(input, JSON.stringify({ ...bug, tracker: 'private' }))
    const { stderr, code } = await run('--input', input)
    expect(stderr).toContain('tracker "private": the only tracker is the public one')
    expect(code).toBe(1)
  }, 30_000)
})

describe('secrets', () => {
  test('are refused in an issue and in a comment, without echoing them', () => {
    const token = ['ghp', '_', 'A'.repeat(36)].join('')
    const refused = problems({ ...bug, fields: { ...bug.fields, actual: `token ${token}` } })
    expect(refused).toContain('looks like a secret')
    expect(refused).not.toContain(token)
    expect(secretFindings(`x\n${token}`)[0]).toMatch(/^line 2: looks like a secret/)
    expect(refusedComment('41', `x ${token}`)).toContain('looks like a secret')
  })
})
