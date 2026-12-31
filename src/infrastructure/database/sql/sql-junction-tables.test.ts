/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  generateJunctionForeignKeyRestoreSQL,
  generateJunctionTableDDL,
  generateJunctionTableName,
  junctionForeignKeyName,
  junctionForeignKeyNamesBefore,
  junctionKeyColumns,
  junctionPrimaryKeyName,
} from './sql-junction-tables'

describe('link table constraint names', () => {
  const long = 'customer_relationship_accounts_marketing_campaign_targets_primary'

  test('a name that fits is the link table, the column and the suffix', () => {
    expect(junctionForeignKeyName('orders_clients', 'client_id')).toBe(
      'orders_clients_client_id_fkey'
    )
    expect(junctionPrimaryKeyName('orders_clients')).toBe('orders_clients_pkey')
  })

  test('a longer one cuts the link table, so the two keys of a long link table stay apart', () => {
    const source = junctionForeignKeyName(long, 'customer_relationship_account_id')
    const related = junctionForeignKeyName(long, 'marketing_campaign_target_id')
    expect(source.length).toBeLessThanOrEqual(63)
    expect(related.length).toBeLessThanOrEqual(63)
    expect(source.endsWith('_customer_relationship_account_id_fkey')).toBe(true)
    expect(source).not.toBe(related)
    expect(junctionPrimaryKeyName(long)).toBe(`${long.slice(0, 58)}_pkey`)
  })

  test('the names a key may carry today include the one an earlier version had cut', () => {
    expect(junctionForeignKeyNamesBefore('orders_clients', 'client_id')).toEqual([
      'orders_clients_client_id_fkey',
    ])
    expect(junctionForeignKeyNamesBefore(long, 'marketing_campaign_target_id')).toEqual([
      junctionForeignKeyName(long, 'marketing_campaign_target_id'),
      `${long}_marketing_campaign_target_id_fkey`.slice(0, 63),
    ])
  })
})

describe('generateJunctionForeignKeyRestoreSQL', () => {
  test('restores one key per end, under the names the link table is created with', () => {
    const ddl = generateJunctionTableDDL(
      { name: 'Report Requests' },
      { name: 'link', relatedTable: 'clients' },
      { dialect: 'sqlite' }
    )
    const [source, related] = generateJunctionForeignKeyRestoreSQL(
      { name: 'Report Requests' },
      { name: 'link', relatedTable: 'clients' }
    )

    expect(ddl).toContain('CONSTRAINT report_requests_clients_report_request_id_fkey')
    expect(source).toContain(
      'ADD CONSTRAINT report_requests_clients_report_request_id_fkey FOREIGN KEY (report_request_id) REFERENCES report_requests(id) NOT VALID'
    )
    expect(related).toContain(
      'ADD CONSTRAINT report_requests_clients_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) NOT VALID'
    )
  })

  test('adds a key only to a column that carries none, whatever its name', () => {
    const [source] = generateJunctionForeignKeyRestoreSQL(
      { name: 'orders' },
      { name: 'link', relatedTable: 'clients' }
    )

    expect(source).toContain("WHERE c.conrelid = 'orders_clients'::regclass AND c.contype = 'f'")
    expect(source).toContain("a.attname = 'order_id'")
    expect(source).toContain('IF NOT EXISTS')
  })

  test('references the base relation of a view-backed end', () => {
    const [source] = generateJunctionForeignKeyRestoreSQL(
      { name: 'orders' },
      { name: 'link', relatedTable: 'clients' },
      new Map([['orders', true]])
    )

    expect(source).toContain('REFERENCES orders_base(id)')
  })
})

describe('generateJunctionTableName', () => {
  test('a second many-to-many to the same table gives each field a table of its own', () => {
    const articles = {
      name: 'articles',
      fields: [
        {
          name: 'source',
          type: 'relationship',
          relationType: 'many-to-many',
          relatedTable: 'sources',
        },
        {
          name: 'featured',
          type: 'relationship',
          relationType: 'many-to-many',
          relatedTable: 'sources',
        },
      ],
    }
    expect(generateJunctionTableName(articles, { name: 'featured', relatedTable: 'sources' })).toBe(
      'articles_sources_featured'
    )
    const ddl = generateJunctionTableDDL(
      articles,
      { name: 'source', relatedTable: 'sources' },
      { dialect: 'sqlite' }
    )
    expect(ddl).toContain('CREATE TABLE IF NOT EXISTS articles_sources_source')
    expect(ddl).toContain('PRIMARY KEY (article_id, source_id)')
    expect(ddl).toContain('CONSTRAINT articles_sources_source_article_id_fkey')
    expect(
      generateJunctionTableName(
        { name: 'articles', fields: [articles.fields[0]!] },
        { name: 'source', relatedTable: 'sources' }
      )
    ).toBe('articles_sources')
  })
})

describe('junctionKeyColumns', () => {
  test('names each end after its singular', () => {
    expect(junctionKeyColumns('orders', 'clients')).toEqual(['order_id', 'client_id'])
  })

  test('a table linked to itself names its related end related_<singular>_id', () => {
    expect(junctionKeyColumns('people', 'people')).toEqual(['person_id', 'related_person_id'])
    const ddl = generateJunctionTableDDL(
      { name: 'people' },
      { name: 'link', relatedTable: 'people' },
      { dialect: 'sqlite' }
    )
    expect(ddl).toContain('PRIMARY KEY (person_id, related_person_id)')
    expect(ddl).toContain('FOREIGN KEY (related_person_id) REFERENCES people(id)')
  })

  test('two tables whose singulars meet keep two distinct columns', () => {
    expect(junctionKeyColumns('person', 'people')).toEqual(['person_id', 'related_person_id'])
  })
})

describe('generateJunctionTableDDL key column types', () => {
  test('a column referencing a text-keyed table is TEXT, the other keeps INTEGER', () => {
    const ddl = generateJunctionTableDDL(
      { name: 'tasks' },
      { name: 'link', relatedTable: 'projects' },
      {
        dialect: 'sqlite',
        tablePrimaryKeyTypes: new Map([
          ['tasks', undefined],
          ['projects', 'text'],
        ]),
      }
    )

    expect(ddl).toContain('task_id INTEGER NOT NULL')
    expect(ddl).toContain('project_id TEXT NOT NULL')
  })

  test('without key types both columns are INTEGER', () => {
    const ddl = generateJunctionTableDDL(
      { name: 'tasks' },
      { name: 'link', relatedTable: 'projects' },
      { dialect: 'sqlite' }
    )

    expect(ddl).toContain('task_id INTEGER NOT NULL')
    expect(ddl).toContain('project_id INTEGER NOT NULL')
  })
})
