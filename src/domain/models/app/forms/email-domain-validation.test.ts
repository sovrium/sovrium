/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateEmailDomains } from './email-domain-validation'

const notes = (read: unknown) => ({ name: 'team_notes', permissions: { read } })
const teamPage = (access: unknown, components: readonly unknown[] = []) => ({
  name: 'team',
  access,
  components,
})
const listOf = (table: string) => ({ type: 'list', dataSource: { table } })

describe('validateEmailDomains', () => {
  test('refuses domains on a form or a page everyone may open', () => {
    expect(
      validateEmailDomains({
        forms: [{ name: 'request', access: { require: 'all', emailDomains: ['a.fr'] } }],
      })
    ).toMatch(/request[\s\S]*emailDomains/)
    expect(
      validateEmailDomains({ pages: [teamPage({ require: 'all', emailDomains: ['a.fr'] })] })
    ).toMatch(/team[\s\S]*emailDomains/)
  })

  test('refuses a page limited to domains drawing a table any signed-in account may read, through a template', () => {
    const verdict = validateEmailDomains({
      tables: [notes('authenticated')],
      components: [
        { name: 'loop-a', $ref: 'loop-b' },
        { name: 'loop-b', children: [{ $ref: 'loop-a' }, listOf('team_notes')] },
      ],
      pages: [teamPage({ require: 'authenticated', emailDomains: ['a.fr'] }, [{ $ref: 'loop-a' }])],
    })
    expect(verdict).toMatch(/team[\s\S]*team_notes/)
  })

  test('refuses a table inheriting a read anyone reaches', () => {
    const verdict = validateEmailDomains({
      tables: [
        { name: 'base', permissions: { read: 'all' } },
        { name: 'team_notes', permissions: { inherit: 'base' } },
      ],
      pages: [
        teamPage({ require: 'authenticated', emailDomains: ['a.fr'] }, [listOf('team_notes')]),
      ],
    })
    expect(verdict).toMatch(/team_notes/)
  })

  test('accepts the gates behind a sign-in over a table read by roles', () => {
    expect(
      validateEmailDomains({
        tables: [notes(['member', 'admin'])],
        forms: [{ name: 'request', access: { require: 'authenticated', emailDomains: ['a.fr'] } }],
        pages: [
          teamPage({ require: 'authenticated', emailDomains: ['a.fr'] }, [listOf('team_notes')]),
        ],
      })
    ).toBe(true)
  })
})
