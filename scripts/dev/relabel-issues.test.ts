/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { fakeGh } from '../lib/fake-gh'
import { commentMarker, withCommentMarker } from '../lib/issue-comments'
import { legacyRow, loadTaxonomy } from '../lib/issue-taxonomy'
import {
  AFTER_DECISION,
  describeRow,
  isAfterDecision,
  rowActionArgs,
  rowTextProblems,
  parseRelabelCsv,
  planIssue,
  relabel,
  splitCsvLine,
  validateRow,
  type RelabelRow,
} from './relabel-issues'

const taxonomy = loadTaxonomy()
const state = (id: number): string => JSON.stringify({ labels: [], type: null, state: 'open', id })
/** `gh api --paginate --slurp` output: one array of pages. */
const pages = (...items: readonly unknown[]): string => JSON.stringify([items])
const commentsOf = (issue: number) => `repos/sovrium/sovrium/issues/${issue}/comments?per_page=100`
const subIssuesOf = (issue: number) =>
  `repos/sovrium/sovrium/issues/${issue}/sub_issues?per_page=100`
const CSV =
  'issue,type,domain,kind,status,source\n# reviewed 2026-10-20\n#12,Bug,tables,regression,ready,\n13,Feature,cli,feature:config-option,needs-info,\n'

describe('CSV', () => {
  test('quotes and comments are honoured', () => {
    expect(splitCsvLine('1,"a, b",c')).toEqual(['1', 'a, b', 'c'])
    expect(parseRelabelCsv(CSV).map((r) => r.issue)).toEqual([12, 13])
  })

  test('a header without the required columns is refused', () => {
    expect(() => parseRelabelCsv('issue,type\n1,Bug\n')).toThrow('header lacks')
  })
})

describe('validateRow', () => {
  test('valid rows pass', () => {
    expect(parseRelabelCsv(CSV).flatMap((r) => validateRow(taxonomy, r))).toEqual([])
  })

  test('unknown values and incoherent kinds are refused', () => {
    const row = {
      issue: 1,
      type: 'Story',
      domain: 'nowhere',
      kind: 'regression',
      status: 'done',
      source: '',
    }
    const problems = validateRow(taxonomy, row)
    expect(problems.join('\n')).toContain('type "Story"')
    expect(problems.join('\n')).toContain('"nowhere" is not a domain')
    expect(problems.join('\n')).toContain('"done" is not a status')
    expect(validateRow(taxonomy, { ...row, type: 'Task', domain: '', status: '' })).toEqual([
      '#1: a kind needs type Bug or Feature, not "Task"',
    ])
    expect(
      validateRow(taxonomy, { ...row, type: 'Bug', domain: '', status: '', kind: 'recipe' })
    ).toEqual(['#1: "recipe" is not a bug: value'])
  })
})

const typed = (type: string, kind = '') => ({
  issue: 826,
  type,
  domain: '',
  kind,
  status: '',
  source: '',
})

describe('planIssue', () => {
  test('replaces the managed axes and drops legacy labels, keeping the rest', () => {
    const [row] = parseRelabelCsv(CSV)
    const plan = planIssue(taxonomy, row!, {
      type: null,
      labels: ['bug', 'domain:cli', 'status:needs-triage', 'good first issue', 'source:agent'],
    })
    expect(plan.setType).toBe('Bug')
    expect([...plan.add].sort()).toEqual(['bug:regression', 'domain:tables', 'status:ready'])
    expect([...plan.remove].sort()).toEqual(['bug', 'domain:cli', 'status:needs-triage'])
  })

  test('empty cells leave their axis untouched', () => {
    const plan = planIssue(
      taxonomy,
      { issue: 5, type: '', domain: '', kind: '', status: '', source: 'release-deferred' },
      { type: 'Bug', labels: ['deferred', 'domain:cli'] }
    )
    expect(plan).toEqual({ issue: 5, add: ['source:release-deferred'], remove: ['deferred'] })
  })

  describe('an empty kind cell on a row with a Type', () => {
    test('keeps the existing bug: label of a Bug', () => {
      const plan = planIssue(taxonomy, typed('Bug'), {
        type: 'Bug',
        labels: ['bug:regression', 'domain:cli'],
      })
      expect(plan).toEqual({ issue: 826, add: [], remove: [] })
    })

    test('keeps the existing feature: label of a Feature', () => {
      const plan = planIssue(taxonomy, typed('Feature'), {
        type: 'Feature',
        labels: ['feature:config-option'],
      })
      expect(plan).toEqual({ issue: 826, add: [], remove: [] })
    })

    test('keeps the kind while setting the Type it belongs to', () => {
      const plan = planIssue(taxonomy, typed('Bug'), { type: null, labels: ['bug:regression'] })
      expect(plan).toEqual({ issue: 826, setType: 'Bug', add: [], remove: [] })
    })

    test('still clears the kind axis the new Type does not have', () => {
      const plan = planIssue(taxonomy, typed('Feature'), {
        type: 'Bug',
        labels: ['bug:regression', 'domain:cli'],
      })
      expect(plan).toEqual({ issue: 826, setType: 'Feature', add: [], remove: ['bug:regression'] })
    })

    test('still clears both kind axes on a Type that has none', () => {
      const plan = planIssue(taxonomy, typed('Task'), {
        type: 'Bug',
        labels: ['bug:regression', 'feature:config-option'],
      })
      expect(plan.remove).toEqual(['bug:regression', 'feature:config-option'])
    })

    test('a filled kind cell still replaces the axis', () => {
      const plan = planIssue(taxonomy, typed('Bug', 'regression'), {
        type: 'Bug',
        labels: ['bug:wrong-behaviour'],
      })
      expect(plan.add).toEqual(['bug:regression'])
      expect(plan.remove).toEqual(['bug:wrong-behaviour'])
    })
  })

  test('every other axis with an empty cell is left alone on a typed row', () => {
    const plan = planIssue(
      taxonomy,
      { issue: 826, type: 'Bug', domain: '', kind: '', status: '', source: '' },
      { type: 'Bug', labels: ['domain:cli', 'status:ready', 'source:agent'] }
    )
    expect(plan).toEqual({ issue: 826, add: [], remove: [] })
  })
})

describe('relabel', () => {
  const routes = [
    [['api', 'repos/sovrium/sovrium/issues/12'], JSON.stringify({ type: null, labels: ['bug'] })],
  ] as const

  test('a dry run only reads', async () => {
    const fake = fakeGh(routes)
    const [row] = parseRelabelCsv(CSV)
    await Effect.runPromise(relabel(fake.gh, taxonomy, [row!], { apply: false }))
    expect(fake.calls).toHaveLength(1)
    expect(fake.writes()).toEqual([])
  })

  test('--apply sets the Type, then edits the labels', async () => {
    const fake = fakeGh(routes)
    const [row] = parseRelabelCsv(CSV)
    await Effect.runPromise(relabel(fake.gh, taxonomy, [row!], { apply: true }))
    expect(fake.writes()[0]).toEqual([
      'api',
      '--method',
      'PATCH',
      'repos/sovrium/sovrium/issues/12',
      '-f',
      'type=Bug',
    ])
    expect(fake.writes()[1]).toEqual(
      expect.arrayContaining(['issue', 'edit', '12', '--remove-label', 'bug'])
    )
  })
})

describe('legacyRow', () => {
  test('drafts a row from legacy labels alone', () => {
    expect(legacyRow(taxonomy, 7, ['config', 'deferred'])).toEqual({
      issue: 7,
      type: 'Feature',
      domain: '',
      kind: 'config-option',
      status: '',
      source: 'release-deferred',
    })
    expect(legacyRow(taxonomy, 8, ['documentation'])?.domain).toBe('docs')
    expect(legacyRow(taxonomy, 9, ['domain:cli'])).toBeNull()
  })
})

describe('row actions: edits, closures, extra labels, parent, sequence', () => {
  const HEADER =
    'issue,type,domain,kind,status,source,action,new_title,body_file,comment_file,duplicate_of,extra_labels,parent,sequence\n'
  const rows = parseRelabelCsv(
    HEADER +
      '30,Bug,tables,wrong-behaviour,,,close-duplicate,,,c.md,12,good first issue;help wanted,,file-before-push\n' +
      '31,Task,docs,,ready,,,"A clearer title",b.md,,,,40,after-decision\n'
  )
  const [dup, edit] = rows as [RelabelRow, RelabelRow]
  const files: Record<string, string> = { 'c.md': 'Same as #12.', 'b.md': 'New body.' }
  const readFile = (path: string): string => files[path] ?? ''

  test('the new columns parse, and an unknown column is refused', () => {
    expect(dup).toMatchObject({
      duplicateOf: 12,
      extraLabels: ['good first issue', 'help wanted'],
      sequence: 'file-before-push',
    })
    expect(edit).toMatchObject({ newTitle: 'A clearer title', parent: 40 })
    expect(() => parseRelabelCsv('issue,type,domain,kind,status,colour\n1,Bug,,,,\n')).toThrow(
      'unknown column(s): colour'
    )
  })

  test('validation: duplicate_of only with close-duplicate, declared extra labels only', () => {
    expect(rows.flatMap((r) => validateRow(taxonomy, r))).toEqual([])
    const { duplicateOf: _d, ...noDup } = dup
    expect(validateRow(taxonomy, noDup)[0]).toContain('close-duplicate needs duplicate_of')
    expect(validateRow(taxonomy, { ...edit, action: 'move-elsewhere' })[0]).toContain(
      'action "move-elsewhere" is not empty or one of close-not-planned'
    )
    expect(validateRow(taxonomy, { ...edit, duplicateOf: 2 })[0]).toContain(
      'duplicate_of applies to close-duplicate rows only'
    )
    expect(validateRow(taxonomy, { ...edit, extraLabels: ['wishlist'] })[0]).toContain(
      'extra label "wishlist" is not in labels.yml'
    )
  })

  test('every text a row posts gets the public scrub', () => {
    const leak = ['See git', 'zz-canary', 'com'].join('.')
    expect(rowTextProblems(dup, { comment: leak }, [])[0]).toContain('private-host')
    expect(rowTextProblems(dup, { comment: 'See specs/tables/x.spec.ts' }, [])).toEqual([])
    expect(rowTextProblems(edit, { body: leak }, [])).toHaveLength(1)
    expect(rowTextProblems(edit, { title: leak }, [])).toHaveLength(1)
    expect(rowTextProblems(edit, { body: '  ' }, [])[0]).toContain('body_file is empty')
  })

  test('order on GitHub: edit, labels, parent, comment, close; ids not numbers', async () => {
    const fake = fakeGh([
      [['api', 'repos/sovrium/sovrium/issues/12', '--jq', '.id'], '9012'],
      [['api', 'repos/sovrium/sovrium/issues/30'], state(9030)],
      [['api', 'repos/sovrium/sovrium/issues/31'], state(9031)],
      [['api', commentsOf(30)], pages()],
      [['api', subIssuesOf(40)], pages()],
    ])
    const dry = await Effect.runPromise(
      relabel(fake.gh, taxonomy, rows, { apply: false, read: readFile })
    )
    expect(fake.writes()).toEqual([])
    expect(describeRow(dry[0]!, dup)).toContain('close (duplicate)')
    expect(describeRow(dry[1]!, edit)).toContain('[sequence: after-decision]')
    await Effect.runPromise(relabel(fake.gh, taxonomy, rows, { apply: true, read: readFile }))
    const writes = fake.writes().map((w) => w.slice(0, 4).join(' '))
    expect(writes).toEqual([
      'api --method PATCH repos/sovrium/sovrium/issues/30',
      'issue edit 30 --repo',
      'issue comment 30 --repo',
      'api --method PATCH repos/sovrium/sovrium/issues/30',
    ])
    const close = fake.writes()[3]!
    expect(close).toEqual(
      expect.arrayContaining(['state_reason=duplicate', 'duplicate_issue_id=9012'])
    )
    expect(fake.writes()[1]).toEqual(
      expect.arrayContaining([
        '--add-label',
        'domain:tables,bug:wrong-behaviour,good first issue,help wanted',
      ])
    )
  })

  test('an after-decision row is refused under --apply and writes nothing', async () => {
    const fake = fakeGh([
      [['api', 'repos/sovrium/sovrium/issues/31'], state(9031)],
      [['api', subIssuesOf(40)], pages()],
    ])
    const [result] = await Effect.runPromise(
      relabel(fake.gh, taxonomy, [edit], { apply: true, read: readFile })
    )
    expect(result?.refused).toBe(true)
    expect(fake.writes()).toEqual([])
    expect(edit.sequence).toBe(AFTER_DECISION)
  })

  test('a parent attaches by the sub-issue id; a closed issue is not closed again', () => {
    const args = rowActionArgs(
      'sovrium/sovrium',
      { ...edit, sequence: '' },
      { title: 'A clearer title' },
      { labels: [], type: null, state: 'open', id: 9031 },
      undefined
    )
    expect(args.map((a) => a.slice(0, 4).join(' '))).toEqual([
      'issue edit 31 --repo',
      'api --method POST repos/sovrium/sovrium/issues/40/sub_issues',
    ])
    expect(args[1]).toEqual(expect.arrayContaining(['-F', 'sub_issue_id=9031']))
    expect(
      rowActionArgs('sovrium/sovrium', dup, {}, { labels: [], type: null, state: 'closed' }, 1)
    ).toEqual([])
  })
})

describe('idempotent re-runs', () => {
  const HEADER =
    'issue,type,domain,kind,status,source,action,new_title,body_file,comment_file,parent\n'
  const [row] = parseRelabelCsv(
    HEADER + '50,Bug,tables,wrong-behaviour,,,close-fixed,"Clear title",b.md,c.md,40\n'
  ) as [RelabelRow]
  const files: Record<string, string> = {
    'c.md': 'Fixed in the next release.\n',
    'b.md': 'Body.\n',
  }
  const readFile = (path: string): string => files[path] ?? ''
  const applied = JSON.stringify({
    labels: ['domain:tables', 'bug:wrong-behaviour'],
    type: 'Bug',
    state: 'closed',
    id: 9050,
    title: 'Clear title',
    body: 'Body.',
  })

  test('the posted comment carries its marker, and the marker ignores whitespace', () => {
    const posted = withCommentMarker('Fixed.\r\n')
    expect(posted).toBe(`Fixed.\n\n${commentMarker('Fixed.')}`)
    expect(posted).toMatch(/<!-- sovrium-comment:[0-9a-f]{64} -->$/)
  })

  test('a fully applied row writes nothing and the dry run says so', async () => {
    for (const comment of [withCommentMarker(files['c.md']!), 'Fixed in the next release.']) {
      const fake = fakeGh([
        [['api', 'repos/sovrium/sovrium/issues/50'], applied],
        [['api', commentsOf(50)], pages({ body: 'unrelated' }, { body: comment })],
        [['api', subIssuesOf(40)], pages({ id: 9050 })],
      ])
      const [dry] = await Effect.runPromise(
        relabel(fake.gh, taxonomy, [row], { apply: false, read: readFile })
      )
      expect(describeRow(dry!, row)).toBe(
        '#50: already conforms  already a sub-issue of #40  comment already posted'
      )
      await Effect.runPromise(relabel(fake.gh, taxonomy, [row], { apply: true, read: readFile }))
      expect(fake.writes()).toEqual([])
    }
  })

  test('an interrupted run finishes only what is left', async () => {
    const half = JSON.stringify({ ...JSON.parse(applied), state: 'open', body: 'Old body.' })
    const fake = fakeGh([
      [['api', 'repos/sovrium/sovrium/issues/50'], half],
      [['api', commentsOf(50)], pages()],
      [['api', subIssuesOf(40)], pages({ id: 1 })],
    ])
    await Effect.runPromise(relabel(fake.gh, taxonomy, [row], { apply: true, read: readFile }))
    const writes = fake.writes()
    expect(writes.map((w) => w.slice(0, 4).join(' '))).toEqual([
      'issue edit 50 --repo',
      'api --method POST repos/sovrium/sovrium/issues/40/sub_issues',
      'issue comment 50 --repo',
      'api --method PATCH repos/sovrium/sovrium/issues/50',
    ])
    expect(writes[0]).not.toContain('--title')
    expect(writes[0]).toContain('--body-file')
    expect(writes[2]?.at(-1)).toBe(withCommentMarker(files['c.md']!))
  })

  test('after-decision is matched as a prefix, so a note never unguards a row', () => {
    expect(isAfterDecision('after-decision')).toBe(true)
    expect(isAfterDecision('after-decision: waits on the pricing call')).toBe(true)
    expect(isAfterDecision(' After-Decision (maintainer)')).toBe(true)
    expect(isAfterDecision('file-before-push')).toBe(false)
    expect(isAfterDecision('before after-decision')).toBe(false)
    expect(isAfterDecision(undefined)).toBe(false)
  })

  test('a noted after-decision row is refused under --apply', async () => {
    const noted: RelabelRow = { ...row, sequence: 'after-decision: GD pending' }
    const fake = fakeGh([
      [['api', 'repos/sovrium/sovrium/issues/50'], state(9050)],
      [['api', commentsOf(50)], pages()],
      [['api', subIssuesOf(40)], pages()],
    ])
    const [result] = await Effect.runPromise(
      relabel(fake.gh, taxonomy, [noted], { apply: true, read: readFile })
    )
    expect(result?.refused).toBe(true)
    expect(fake.writes()).toEqual([])
  })
})

describe('legacyRow after a sync renamed the legacy labels', () => {
  test('an untyped issue is drafted from the renamed target', () => {
    expect(legacyRow(taxonomy, 7, ['feature:config-option', 'source:release-deferred'])).toEqual({
      issue: 7,
      type: 'Feature',
      domain: '',
      kind: 'config-option',
      status: '',
      source: 'release-deferred',
    })
    expect(legacyRow(taxonomy, 8, ['domain:docs'])).toMatchObject({ type: 'Task', domain: 'docs' })
  })

  test('a typed issue is not drafted from renamed targets alone', () => {
    expect(legacyRow(taxonomy, 8, ['domain:docs'], 'Bug')).toBeNull()
    // A legacy KEY still drafts on a typed issue, as before.
    expect(legacyRow(taxonomy, 9, ['config'], 'Bug')?.kind).toBe('config-option')
  })
})
