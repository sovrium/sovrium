/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateSharedPasswords } from './shared-password-validation'

const env = [{ key: 'SURVEY_PASSWORD' }]

describe('validateSharedPasswords', () => {
  test('a password read from a variable with no default passes', () => {
    expect(
      validateSharedPasswords({
        env,
        forms: [{ name: 'survey', access: { password: '$env.SURVEY_PASSWORD' } }],
      })
    ).toBe(true)
  })

  test('a password variable that declares a default is refused, naming it', () => {
    const verdict = validateSharedPasswords({
      env: [{ key: 'SURVEY_PASSWORD', default: 'changeme' }],
      forms: [{ name: 'survey', access: { password: '$env.SURVEY_PASSWORD' } }],
    })
    expect(verdict).toContain('SURVEY_PASSWORD')
    expect(verdict).toContain('survey')
  })

  test('a page password reading a defaulted variable is refused too', () => {
    const verdict = validateSharedPasswords({
      env: [{ key: 'SURVEY_PASSWORD', default: 'x' }],
      pages: [{ name: 'kit', access: { password: '$env.SURVEY_PASSWORD' } }],
    })
    expect(verdict).toContain('Page "kit"')
  })

  test('a page with a password drawing a table everyone may read is refused', () => {
    const page = {
      name: 'press-kit',
      access: { password: '$env.SURVEY_PASSWORD' },
      components: [{ type: 'list', dataSource: { table: 'press_releases' } }],
    }
    const verdict = validateSharedPasswords({
      env,
      pages: [page],
      tables: [{ name: 'press_releases', permissions: { read: 'all' } }],
    })
    expect(verdict).toContain('press-kit')
    expect(verdict).toContain('press_releases')
    expect(
      validateSharedPasswords({
        env,
        pages: [page],
        tables: [{ name: 'press_releases', permissions: { read: ['admin'] } }],
      })
    ).toBe(true)
  })

  describe('every table the page names counts, wherever it is named', () => {
    const tables = [{ name: 'press_releases', permissions: { read: 'all' } }]
    const access = { password: '$env.SURVEY_PASSWORD' }
    const list = { type: 'list', dataSource: { table: 'press_releases' } }

    test.each([
      ['a $ref to a template', { components: [{ $ref: 'releases' }] }],
      ['a component reference', { components: [{ component: 'releases' }] }],
      [
        'a reference inside a container',
        { components: [{ type: 'div', children: [{ $ref: 'releases' }] }] },
      ],
      ['a reference of a reference', { components: [{ $ref: 'wrapper' }] }],
      ["the page's own dataSource", { dataSource: { table: 'press_releases', mode: 'single' } }],
      ["the page's collection", { collection: { table: 'press_releases' } }],
    ])('%s is refused', (_label, shape) => {
      const verdict = validateSharedPasswords({
        env,
        tables,
        components: [
          { name: 'releases', ...list },
          { name: 'wrapper', type: 'div', children: [{ $ref: 'releases' }] },
        ],
        pages: [{ name: 'press-kit', access, ...shape }],
      })
      expect(verdict).toContain('press-kit')
      expect(verdict).toContain('press_releases')
    })

    test('a template referencing itself ends the walk', () => {
      expect(
        validateSharedPasswords({
          env,
          tables,
          components: [{ name: 'loop', type: 'div', children: [{ $ref: 'loop' }] }],
          pages: [{ name: 'press-kit', access, components: [{ $ref: 'loop' }] }],
        })
      ).toBe(true)
    })
  })

  test('a page with no password drawing a public table passes', () => {
    expect(
      validateSharedPasswords({
        pages: [{ name: 'news', components: [{ dataSource: { table: 'posts' } }] }],
        tables: [{ name: 'posts', permissions: { read: 'all' } }],
      })
    ).toBe(true)
  })

  test('a page with a password drawing a table any signed-in account may read is refused', () => {
    const page = {
      name: 'press-kit',
      access: { password: '$env.SURVEY_PASSWORD' },
      components: [{ type: 'list', dataSource: { table: 'press_releases' } }],
    }
    const verdict = validateSharedPasswords({
      env,
      pages: [page],
      tables: [{ name: 'press_releases', permissions: { read: 'authenticated' } }],
    })
    expect(verdict).toContain('press-kit')
    expect(verdict).toContain('press_releases')
  })

  test('a page placing a password form is refused, naming the page and the form, through templates too', () => {
    const forms = [
      { name: 'board-survey', access: { password: '$env.SURVEY_PASSWORD' } },
      { name: 'open-feedback' },
    ]
    const direct = validateSharedPasswords({
      env,
      forms,
      pages: [{ name: 'lounge', components: [{ type: 'form', formRef: 'board-survey' }] }],
    })
    expect(direct).toContain('lounge')
    expect(direct).toContain('board-survey')
    expect(direct).toContain('access.password')
    const viaTemplate = validateSharedPasswords({
      env,
      forms,
      components: [{ name: 'survey-block', children: [{ type: 'form', formRef: 'board-survey' }] }],
      pages: [{ name: 'lounge', components: [{ $ref: 'survey-block' }] }],
    })
    expect(viaTemplate).toContain('board-survey')
    expect(
      validateSharedPasswords({
        env,
        forms,
        pages: [{ name: 'lounge', components: [{ type: 'form', formRef: 'open-feedback' }] }],
      })
    ).toBe(true)
  })

  test('a table judged on the grants it resolves to: inherit counts, a role list beside it does not', () => {
    const page = {
      name: 'press-kit',
      access: { password: '$env.SURVEY_PASSWORD' },
      components: [{ type: 'list', dataSource: { table: 'press_releases' } }],
    }
    const inherited = validateSharedPasswords({
      env,
      pages: [page],
      tables: [
        { name: 'newsroom', permissions: { read: 'all' } },
        { name: 'press_releases', permissions: { inherit: 'newsroom' } },
      ],
    })
    expect(inherited).toContain('press_releases')
    expect(
      validateSharedPasswords({
        env,
        pages: [page],
        tables: [
          { name: 'newsroom', permissions: { read: 'all' } },
          {
            name: 'press_releases',
            permissions: { inherit: 'newsroom', override: { read: ['admin'] } },
          },
        ],
      })
    ).toBe(true)
  })

  test('templates placing one another, twice each and in a cycle, are each read once', () => {
    const depth = 40
    const components = Array.from({ length: depth }, (_, index) => ({
      name: `block-${index}`,
      children:
        index + 1 < depth
          ? [{ $ref: `block-${index + 1}` }, { $ref: `block-${index + 1}` }, { $ref: 'block-0' }]
          : [{ type: 'list', dataSource: { table: 'press_releases' } }],
    }))
    const verdict = validateSharedPasswords({
      env,
      components,
      pages: [
        {
          name: 'press-kit',
          access: { password: '$env.SURVEY_PASSWORD' },
          components: [{ $ref: 'block-0' }],
        },
      ],
      tables: [{ name: 'press_releases', permissions: { read: 'all' } }],
    })
    expect(verdict).toContain('press_releases')
  })
})

/** The members table, under the permissions a case gives it. */
const members = (permissions: Record<string, unknown>) => ({ name: 'members', permissions })

describe('validateSharedPasswords — a table readPassword', () => {
  const clubEnv = [{ key: 'MEMBERS_PASSWORD' }, { key: 'PRESS_KIT_PASSWORD' }]
  const membersPage = {
    name: 'members',
    access: { require: 'all', password: '$env.MEMBERS_PASSWORD' },
    components: [{ type: 'list', dataSource: { table: 'members' } }],
  }

  test('a readPassword a page asks for, on a table read by roles, passes', () => {
    expect(
      validateSharedPasswords({
        env: clubEnv,
        pages: [membersPage],
        tables: [members({ read: ['admin'], readPassword: '$env.MEMBERS_PASSWORD' })],
      })
    ).toBe(true)
    expect(
      validateSharedPasswords({
        env: clubEnv,
        pages: [membersPage],
        tables: [members({ readPassword: '$env.MEMBERS_PASSWORD' })],
      })
    ).toBe(true)
  })

  test('a readPassword on a table everyone may read is refused, naming readPassword before the page rule', () => {
    expect(
      validateSharedPasswords({
        env: clubEnv,
        pages: [membersPage],
        tables: [members({ read: 'all', readPassword: '$env.MEMBERS_PASSWORD' })],
      })
    ).toBe(
      'Table "members" lets everyone read it, so its readPassword admits nobody new: remove readPassword or narrow read.'
    )
  })

  test('a readPassword on a table any signed-in account may read is refused the same way', () => {
    expect(
      validateSharedPasswords({
        env: clubEnv,
        pages: [membersPage],
        tables: [members({ read: 'authenticated', readPassword: '$env.MEMBERS_PASSWORD' })],
      })
    ).toContain('so its readPassword admits nobody new')
  })

  test('a readPassword no page asks for is refused, naming the table and the variable', () => {
    expect(
      validateSharedPasswords({
        env: clubEnv,
        pages: [membersPage],
        tables: [members({ readPassword: '$env.PRESS_KIT_PASSWORD' })],
      })
    ).toBe(
      'Table "members" reads its password from $env.PRESS_KIT_PASSWORD, but no page asks for that password, so nobody could ever unlock it: guard a page with access.password: $env.PRESS_KIT_PASSWORD or remove readPassword.'
    )
  })

  test('a form asking the same password does not count as a page asking it', () => {
    expect(
      validateSharedPasswords({
        env: clubEnv,
        forms: [{ name: 'survey', access: { password: '$env.MEMBERS_PASSWORD' } }],
        tables: [members({ readPassword: '$env.MEMBERS_PASSWORD' })],
      })
    ).toContain('no page asks for that password')
  })

  test('a readPassword whose variable declares a default is refused as a page password is', () => {
    const verdict = validateSharedPasswords({
      env: [{ key: 'MEMBERS_PASSWORD', default: 'oars' }],
      tables: [members({ readPassword: '$env.MEMBERS_PASSWORD' })],
    })
    expect(verdict).toContain('Table "members": readPassword reads $env.MEMBERS_PASSWORD')
    expect(verdict).toContain('declares a default')
  })
})
