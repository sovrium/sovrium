/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectCurrentUserLookalikeWarnings,
  collectCurrentUserReferenceDeprecations,
  collectCurrentUserReferenceProblems,
} from './row-rule-reference-validation'

const table = (name: string, rules: Readonly<Record<string, unknown>>, extra = {}) => ({
  name,
  rowLevelPermissions: rules,
  ...extra,
})

const leaf = (value: unknown) => ({ when: { field: 'author', operator: 'neq', value } })

const messages = (config: unknown): readonly string[] =>
  collectCurrentUserReferenceProblems(config).map((problem) => problem.message)

const ANY = 'one of `$currentUser.id`, `$currentUser.email`, `$currentUser.role`'

describe('collectCurrentUserReferenceProblems — row rules', () => {
  test('names the table, the rule, the field, the value and the nearest spelling', () => {
    expect(messages({ tables: [table('drafts', { write: leaf(' $CurrentUser.email') })] })).toEqual(
      [
        'table "drafts": the write row rule compares "author" with " $CurrentUser.email", which names $currentUser but is not a reference the engine resolves. Write `$currentUser.email` instead.',
      ]
    )
  })

  test('offers the known spellings when none is close, never the active scope', () => {
    const [unknown, active] = messages({
      tables: [
        table('a', { read: leaf('$currentUser.name') }),
        table('b', { read: leaf('$CurrentUser.activeAssignment') }),
      ],
    })
    expect(unknown).toContain(`Write ${ANY}`)
    expect(active).toContain(`Write ${ANY}`)
    expect(active).not.toContain('activeAssignment`')
  })

  test('repairs the prefix of an assignment path', () => {
    expect(
      messages({ tables: [table('a', { read: leaf('$CURRENTUSER.assignments.projects') })] })[0]
    ).toContain('Write `$currentUser.assignments.projects` instead.')
  })

  test('names each list entry and each branch of a group', () => {
    const found = collectCurrentUserReferenceProblems({
      tables: [
        table('drafts', {
          delete: {
            when: {
              logic: 'or',
              conditions: [
                { field: 'author', operator: 'in', value: ['$currentuser.email', 'x'] },
                { field: 'owner', operator: 'eq', value: '$currentUser.mail' },
              ],
            },
          },
        }),
      ],
    })
    expect(found.map((problem) => problem.value)).toEqual([
      '"$currentuser.email"',
      '"$currentUser.mail"',
    ])
  })

  test('a rule whose references resolve, or that names no one, is not named', () => {
    expect(
      messages({
        tables: [
          table('a', { read: leaf('$currentUser.email') }),
          table('b', {
            read: { when: { field: 'author', operator: 'in', value: ['$currentUser.id', 'x'] } },
          }),
          table('c', { read: leaf('published') }),
          { name: 'd', fields: [{ name: 'owner', type: 'user', default: '$CurrentUser' }] },
        ],
      })
    ).toEqual([])
  })
})

describe('collectCurrentUserReferenceProblems — filters', () => {
  test('names a view, a page and a form by where the value stands', () => {
    const found = messages({
      tables: [
        table(
          'tickets',
          {},
          {
            views: [
              {
                id: 'mine',
                filters: {
                  and: [{ field: 'by', operator: 'equals', value: '$currentUser.email' }],
                },
              },
              {
                id: 'typo',
                filters: { and: [{ field: 'by', operator: 'equals', value: '$currentUser.mail' }] },
              },
            ],
          }
        ),
      ],
      pages: [
        {
          name: 'mine',
          components: [
            {
              type: 'list',
              children: [
                {
                  type: 'list',
                  dataSource: {
                    table: 't',
                    filter: [{ field: 'by', operator: 'eq', value: '$CurrentUser.email' }],
                  },
                },
              ],
            },
          ],
        },
      ],
      forms: [
        {
          name: 'escalate',
          fields: [
            {
              optionsSource: {
                table: 't',
                filter: [{ field: 'to', operator: 'eq', value: ' $currentUser.id' }],
              },
            },
          ],
        },
      ],
    })
    expect(found).toHaveLength(3)
    expect(found[0]).toStartWith(
      'table "tickets" view "typo": the filter compares "by" with "$currentUser.mail"'
    )
    expect(found[1]).toStartWith(
      'page "mine": the data-source filter compares "by" with "$CurrentUser.email"'
    )
    expect(found[1]).toEndWith('Write `$currentUser.email` instead.')
    expect(found[2]).toStartWith(
      'form "escalate": the choice filter compares "to" with " $currentUser.id"'
    )
  })

  test('a page filter may be offered the active scope', () => {
    const [message] = messages({
      pages: [
        {
          name: 'p',
          dataSource: {
            filter: [{ field: 'c', operator: 'eq', value: '$currentuser.activeassignment' }],
          },
        },
      ],
    })
    expect(message).toContain('Write `$currentUser.activeAssignment` instead.')
  })

  test('ignores anything that is not a config', () => {
    expect(collectCurrentUserReferenceProblems(undefined)).toEqual([])
    expect(collectCurrentUserReferenceProblems({ tables: 'x', pages: 3 })).toEqual([])
  })
})

/** A help desk whose ticket picker and per-reader page both filter on `value`. */
const linked = (value: string) => ({
  tables: [
    {
      name: 'escalations',
      fields: [
        { name: 'note' },
        {
          name: 'ticket',
          selection: { filter: { field: 'opened_by', operator: 'equals', value } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'my-ticket',
      collection: { table: 'tickets', filter: [{ field: 'opened_by', operator: 'eq', value }] },
    },
  ],
})

const deprecations = (config: unknown): readonly string[] =>
  collectCurrentUserReferenceDeprecations(config).map((warning) => warning.message)

describe('the relationship selection filter and the page collection filter', () => {
  test('a misspelled reference is not refused at either', () => {
    expect(messages(linked('$currentUser.mail'))).toEqual([])
  })

  test('it is warned about at both, naming the field and the page, and saying it will be refused later', () => {
    const found = deprecations(linked('$currentUser.mail'))
    expect(found).toHaveLength(2)
    expect(found[0]).toStartWith(
      'table "escalations" field "ticket": the selection filter compares "opened_by" with "$currentUser.mail"'
    )
    expect(found[1]).toStartWith(
      'page "my-ticket": the collection filter compares "opened_by" with "$currentUser.mail"'
    )
    for (const message of found) {
      expect(message).toEndWith('will be refused in a later release.')
    }
  })

  test('spelled right, neither is warned about', () => {
    expect(deprecations(linked('$currentUser.email'))).toEqual([])
  })

  test('the positions that refuse are never warned about as deprecated', () => {
    const config = { tables: [table('t', { read: leaf('$currentUser.mail') })] }
    expect(messages(config)).toHaveLength(1)
    expect(deprecations(config)).toEqual([])
  })
})

describe('collectCurrentUserLookalikeWarnings', () => {
  test('warns about a value that reads like the signed-in person, naming the spelling to write', () => {
    const config = {
      tables: [table('board', { read: leaf('{{currentUser.email}}') })],
      pages: [
        {
          name: 'mine',
          dataSource: { table: 't', filter: [{ field: 'opened_by', value: '$curentUser.Email' }] },
        },
      ],
    }
    const warnings = collectCurrentUserLookalikeWarnings(config).map((warning) => warning.message)
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('table "board"')
    expect(warnings[0]).toContain('compared as text')
    expect(warnings[0]).toContain('`$currentUser.email`')
    expect(warnings[1]).toContain('page "mine"')
    expect(warnings[1]).toContain('`$currentUser.email`')
  })

  test('warns about nothing a reference, a refused spelling or a literal', () => {
    for (const value of ['$currentUser.email', '$currentUser.mail', 'editors@journal.example']) {
      expect(
        collectCurrentUserLookalikeWarnings({ tables: [table('t', { read: leaf(value) })] })
      ).toEqual([])
    }
  })
})
