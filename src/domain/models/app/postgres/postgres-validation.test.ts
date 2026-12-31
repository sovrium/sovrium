/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DECLARABLE_POSTGRES_EXTENSIONS,
  POSTGRES_BLOCK_NEEDS_POSTGRES,
  extensionRefusal,
  isPostgresTypeSpelling,
  postgresBlockEngineRefusal,
  validatePostgresDeclarations,
} from './postgres-validation'

const tables = [
  {
    name: 'members',
    fields: [
      { name: 'username', type: 'single-line-text' },
      { name: 'active', type: 'checkbox' },
      { name: 'bio', type: 'long-text', translatable: true },
    ],
  },
  {
    name: 'tickets',
    fields: [
      { name: 'priority', type: 'single-select', options: ['low', { value: 'urgent' }] },
      { name: 'total', type: 'decimal' },
    ],
  },
  { name: 'remote', fields: [{ name: 'label', type: 'single-line-text' }], source: {} },
]

const withBlock = (postgres: object) =>
  validatePostgresDeclarations({ tables, postgres } as Parameters<
    typeof validatePostgresDeclarations
  >[0])

describe('extensionRefusal', () => {
  test('the allow-list holds 47 names and refuses nothing on it', () => {
    expect(DECLARABLE_POSTGRES_EXTENSIONS.size).toBe(47)
    expect([...DECLARABLE_POSTGRES_EXTENSIONS].map(extensionRefusal)).toEqual(
      [...DECLARABLE_POSTGRES_EXTENSIONS].map(() => undefined)
    )
  })

  test('names what a refused extension reaches, by name and by pattern', () => {
    expect(extensionRefusal('file_fdw')).toContain("the server's file system")
    expect(extensionRefusal('mysql_fdw')).toContain('other databases')
    expect(extensionRefusal('plv8u')).toContain(
      'programs in a language the database does not sandbox'
    )
    expect(extensionRefusal('pg_cron')).toContain('jobs the server runs on its own schedule')
    expect(extensionRefusal('pageinspect')).toContain("the server's storage below the tables")
    expect(extensionRefusal('pg_stat_statements')).toBe(
      'The PostgreSQL extension "pg_stat_statements" is refused: it gives SQL access to the statements other sessions run, which an app\'s configuration may not grant.'
    )
    expect(extensionRefusal('pg_net')).toBe(
      'The PostgreSQL extension "pg_net" is refused: it gives SQL access to the network, which an app\'s configuration may not grant.'
    )
  })

  test('refuses any other name as off the list', () => {
    expect(extensionRefusal('xml2')).toBe(
      'The PostgreSQL extension "xml2" is not on the list of extensions an app may declare.'
    )
  })
})

describe('isPostgresTypeSpelling', () => {
  test.each([
    'citext',
    'vector(3)',
    'numeric(12,2)',
    'numeric(12, 2)',
    'extensions.citext',
    'double precision',
    'character varying(40)',
    'timestamp(3) with time zone',
    'timestamp with time zone',
    'text[]',
    'int4range',
  ])('accepts %p', (type) => {
    expect(isPostgresTypeSpelling(type)).toBe(true)
  })

  test.each([
    'uuid not null',
    'text default now',
    'numeric(12,2) default 0',
    'text collate c',
    'integer references members',
    'text generated always',
    'timestamp with time zone default now',
    'double',
    'varchar (40) x',
    'citext(',
    'numeric(a)',
  ])('refuses %p', (type) => {
    expect(isPostgresTypeSpelling(type)).toBe(false)
  })
})

describe('validatePostgresDeclarations', () => {
  test('passes an app without a block, and a valid block', () => {
    expect(validatePostgresDeclarations({ tables })).toBe(true)
    expect(
      withBlock({
        extensions: [{ name: 'citext' }],
        types: [
          { name: 'priority', kind: 'enum', values: ['urgent', 'low'] },
          { name: 'positive', kind: 'domain', base: 'numeric(12,2)', check: 'VALUE > 0' },
        ],
        columns: {
          'members.username': 'citext',
          'tickets.priority': 'priority',
          'tickets.total': 'positive',
        },
      })
    ).toBe(true)
  })

  test('refuses a field kind that keeps its own column, a translatable field and an outside table', () => {
    expect(withBlock({ columns: { 'members.active': 'citext' } })).toContain(
      'a checkbox field keeps its own column type.'
    )
    expect(withBlock({ columns: { 'members.bio': 'citext' } })).toContain(
      'a translatable long-text field keeps its translations in a column of its own type.'
    )
    expect(withBlock({ columns: { 'remote.label': 'citext' } })).toContain(
      'reads its rows from another database'
    )
  })

  test('takes on a number field only a declared domain over a numeric type', () => {
    expect(withBlock({ columns: { 'tickets.total': 'citext' } })).toContain(
      'an integer or decimal field takes only a declared domain over a numeric type.'
    )
    expect(
      withBlock({
        types: [{ name: 'label', kind: 'domain', base: 'text' }],
        columns: { 'tickets.total': 'label' },
      })
    ).toContain('takes only a declared domain over a numeric type.')
  })

  test('refuses a type spelling outside the grammar', () => {
    expect(withBlock({ columns: { 'members.username': 'citext(' } })).toContain(
      'a type is written as one type name, maybe with numbers in parentheses or [] after it, such as citext, vector(3), numeric(12,2) or text[], and nothing after it.'
    )
    expect(withBlock({ types: [{ name: 'd', kind: 'domain', base: 'numeric(' }] })).toContain(
      'as the base of the domain "d"'
    )
  })
})

/** The block with one function and one secret, validated against `env`. */
const secretApp = (env: readonly object[]) =>
  validatePostgresDeclarations({
    tables,
    env,
    postgres: {
      functions: [
        {
          name: 'signed',
          returns: 'text',
          language: 'sql',
          body: "SELECT current_setting('sovrium_secret.key')",
          call: ['member'],
        },
      ],
      secrets: [{ name: 'key', env: 'SIGNING_KEY', roles: ['member'] }],
    },
  } as Parameters<typeof validatePostgresDeclarations>[0])

describe('the secrets of the block', () => {
  test('are checked against the variables env declares, after the functions', () => {
    expect(secretApp([{ key: 'SIGNING_KEY' }])).toBe(true)
    expect(secretApp([])).toBe(
      'postgres.secrets: the secret "key" reads SIGNING_KEY, which env does not declare.'
    )
  })
})

describe('postgresBlockEngineRefusal', () => {
  test('refuses a block, even empty, on SQLite only', () => {
    expect(postgresBlockEngineRefusal({ postgres: {} }, 'sqlite')).toBe(
      POSTGRES_BLOCK_NEEDS_POSTGRES
    )
    expect(postgresBlockEngineRefusal({ postgres: {} }, 'postgres')).toBeUndefined()
    expect(postgresBlockEngineRefusal({}, 'sqlite')).toBeUndefined()
  })
})
