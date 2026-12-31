/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOutsideTableRoads } from './source-road-validation'
import type { App } from '../app'

const customers = {
  id: 40,
  name: 'customers',
  source: { connection: 'ops-db', table: 'crm.customers', primaryKey: 'customer_id' },
  fields: [{ id: 1, name: 'customer_id', type: 'integer' }],
}

const own = { id: 1, name: 'notes', fields: [{ id: 1, name: 'body', type: 'long-text' }] }

const appWith = (extra: Record<string, unknown>, tables: unknown[] = [own, customers]) =>
  ({ name: 'ops', tables, ...extra }) as unknown as App

const SENTENCE =
  'whose rows live in an outside database: this version serves it through the records API and the page components that list or show records.'

/** The refusal of a read model reading the outside customers. */
const outside = (rm: string) =>
  `Read model '${rm}' reads table 'customers', whose rows live in an outside database: a read model reads the app's own tables.`

describe('validateOutsideTableRoads', () => {
  test('refuses nothing in an app without an outside table, or with only served roads', () => {
    expect(validateOutsideTableRoads(appWith({}, [own]))).toEqual([])
    const page = {
      name: 'customers',
      path: '/customers',
      components: [
        { type: 'table', dataSource: { table: 'customers' } },
        { type: 'list', dataSource: { table: 'customers' } },
        { type: 'card', dataSource: { table: 'customers', mode: 'single' } },
      ],
    }
    expect(validateOutsideTableRoads(appWith({ pages: [page] }))).toEqual([])
  })

  test('refuses an automation step of any operator, nested too, naming the step', () => {
    const automations = [
      {
        name: 'weekly-digest',
        trigger: { type: 'cron' },
        actions: [
          {
            name: 'each',
            type: 'loop',
            props: {
              actions: [
                {
                  name: 'readCustomers',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'customers' },
                },
              ],
            },
          },
          { name: 'ask', type: 'approval', props: { tables: { names: ['customers'] } } },
        ],
      },
    ]
    expect(validateOutsideTableRoads(appWith({ automations }))).toEqual([
      `Step 'readCustomers' of automation 'weekly-digest' names table 'customers', ${SENTENCE}`,
      `Step 'ask' of automation 'weekly-digest' names table 'customers', ${SENTENCE}`,
    ])
  })

  test('refuses a projectKey webhook, a form, an agent and an app action', () => {
    const refusals = validateOutsideTableRoads(
      appWith(
        {
          automations: [
            {
              name: 'ingest',
              trigger: { type: 'webhook', auth: { type: 'projectKey', table: 'customers' } },
              actions: [],
            },
          ],
          forms: [{ name: 'new-customer', submitTo: { table: 'customers' } }],
          agents: [{ name: 'helper', tools: { tables: ['customers'] } }],
          actions: [{ name: 'tidy', table: 'customers' }],
        },
        [own, customers]
      )
    )
    expect(refusals.map((message) => message.split(' names ')[0])).toEqual([
      "The webhook of automation 'ingest'",
      "Form 'new-customer'",
      "Agent 'helper'",
      "Action 'tidy'",
    ])
  })

  test('refuses another kind of page component, and a page collection, naming them', () => {
    const page = {
      name: 'dashboard',
      path: '/dashboard',
      collection: { table: 'customers' },
      components: [
        { type: 'section', children: [{ type: 'chart', dataSource: { table: 'customers' } }] },
      ],
    }
    expect(validateOutsideTableRoads(appWith({ pages: [page] }))).toEqual([
      `The collection of page 'dashboard' names table 'customers', ${SENTENCE}`,
      `Component 'chart' of page 'dashboard' names table 'customers', ${SENTENCE}`,
    ])
  })

  test('refuses a read model of either kind reading an outside table, naming both', () => {
    const notes = {
      ...own,
      fields: [
        ...own.fields,
        { id: 2, name: 'customer', type: 'relationship', relatedTable: 'customers' },
      ],
    }
    const readModels = [
      { name: 'by-customer', kind: 'query', table: 'customers', fields: ['customer_id'] },
      {
        name: 'notes-with-customer',
        kind: 'query',
        table: 'notes',
        include: [{ field: 'customer', fields: ['customer_id'] }],
      },
      { name: 'directory', kind: 'code', reads: ['notes', 'customers'], code: '' },
      { name: 'own-notes', kind: 'code', reads: ['notes'], code: '' },
    ]
    expect(validateOutsideTableRoads(appWith({ readModels }, [notes, customers]))).toEqual([
      outside('by-customer'),
      outside('notes-with-customer'),
      outside('directory'),
    ])
  })
})
