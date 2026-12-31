/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { migratedPagesReportSchema } from './migrated-pages-report'
import {
  planRetoolClassicPages,
  retoolPageNameOf,
  type RetoolClassicPagesResult,
  type RetoolPageEntry,
} from './retool-classic-pages-migrate'
import type { RetoolPageNode } from './retool-classic-page-drafts'

const encoder = new TextEncoder()

const files = (record: Readonly<Record<string, string>>) =>
  Object.entries(record).map(([path, text]) => ({ path, bytes: encoder.encode(text) }))

const METADATA = JSON.stringify({
  toolscriptVersion: '1.0.0',
  appTemplate: { rootScreen: 'customerDetails', version: '4.67.0' },
})

/** Two screens and a shared header, in the pinned export's grammar. */
const crm = files({
  'main.rsx': `<App>
  <Include src="./src/customers.rsx" />
  <Include src="./src/customerDetails.rsx" />
  <Include src="./header.rsx" />
</App>`,
  'header.rsx': `<Frame id="$header" type="header">
  <Text id="brand" value="Harbour CRM" />
  <Navigation id="navigation1" />
</Frame>`,
  'src/customers.rsx': `<Screen id="customers" title="Customers" urlSlug="" uuid="1">
  <SqlQueryUnified id="getCustomers" query={include("../lib/getCustomers.sql", "string")} />
  <Frame id="$main" type="main">
    <Container id="panel" showHeader={true}>
      <Header><Text id="title" value="Customers" /></Header>
      <View id="v1" viewKey="View 1">
        <Table id="customersTable" data="{{ getCustomers.data }}" />
        <KeyValue id="summary" data="{{ customersTable.selectedRow }}" />
        <Chart id="revenue" />
      </View>
    </Container>
  </Frame>
</Screen>`,
  'src/customerDetails.rsx': `<Screen id="customerDetails" title={null} urlSlug="clients/detail" uuid="2">
  <Frame id="$main" type="main"><Text id="t" value="Details" /></Frame>
</Screen>`,
  'lib/getCustomers.sql': 'select * from customers',
  'metadata.json': METADATA,
})

const planned = (result: RetoolClassicPagesResult) => {
  if (!result.ok) throw new Error(result.reason)
  return result
}

const nodesOf = (nodes: readonly RetoolPageNode[]): readonly RetoolPageNode[] =>
  nodes.flatMap((node) => [node, ...nodesOf(node.children ?? [])])

const pageNamed = (pages: readonly RetoolPageEntry[], name: string): RetoolPageEntry => {
  const page = pages.find((candidate) => candidate.name === name)
  if (page === undefined) throw new Error(`no page ${name}`)
  return page
}

const decodesAsApp = (pages: readonly RetoolPageEntry[]): boolean =>
  Schema.decodeExit(AppSchema)({ name: 'harbour-crm', pages })._tag === 'Success'

describe('planRetoolClassicPages: pages', () => {
  const result = planned(planRetoolClassicPages(crm))

  test('writes each screen as a page in include order, named in kebab-case, the root not moved', () => {
    expect(result.report.created.map(({ name, path, file }) => ({ name, path, file }))).toEqual([
      { name: 'customers', path: '/customers', file: 'src/customers.rsx' },
      { name: 'customer-details', path: '/clients/detail', file: 'src/customerDetails.rsx' },
    ])
    expect(result.pages.map((page) => page.meta.title)).toEqual(['Customers', 'customerDetails'])
  })

  test('writes the shared header in place at the top of every page, its navigation reported', () => {
    for (const page of result.pages) {
      expect(page.components[0]).toMatchObject({ type: 'text', content: 'Harbour CRM' })
      expect(result.report.unmapped).toContainEqual({
        page: page.name,
        at: `${page.name}:/components/1`,
        component: 'Navigation',
        reason: 'not-in-table',
      })
    }
  })

  test('gives every node a fresh key, unique within its page', () => {
    for (const page of result.pages) {
      const keys = nodesOf(page.components).map((node) => node.key)
      expect(keys.every((key) => typeof key === 'string' && /^[a-z0-9-]+$/.test(key))).toBe(true)
      expect(new Set(keys).size).toBe(keys.length)
    }
  })

  test('writes pages the app schema accepts, and a section the report schema accepts', () => {
    expect(decodesAsApp(result.pages)).toBe(true)
    expect(Schema.is(migratedPagesReportSchema)(result.report)).toBe(true)
  })

  test('is deterministic: the same export gives the same plan', () => {
    expect(planRetoolClassicPages(crm)).toEqual(result)
  })
})

describe('planRetoolClassicPages: the hand-off', () => {
  const result = planned(planRetoolClassicPages(crm))
  const customers = pageNamed(result.pages, 'customers')

  test('lists the table’s binding verbatim on the node it sat on, the table unbound', () => {
    const table = nodesOf(customers.components).findIndex((node) => node.type === 'table')
    expect(table).toBeGreaterThan(-1)
    expect(result.report.unbound).toEqual([
      {
        page: 'customers',
        node: 'customers:/components/1/children/1',
        component: 'Table',
        expression: '{{ getCustomers.data }}',
      },
    ])
    expect(JSON.stringify(result.pages)).not.toContain('{{')
  })

  test('reports the key-value list and the chart where they sat, and draws neither', () => {
    expect(result.report.unmapped.filter((entry) => entry.page === 'customers')).toEqual([
      {
        page: 'customers',
        at: 'customers:/components/1',
        component: 'Navigation',
        reason: 'not-in-table',
      },
      {
        page: 'customers',
        at: 'customers:/components/1/children/2',
        component: 'KeyValue',
        reason: 'required-value-missing',
        missing: 'items',
      },
      {
        page: 'customers',
        at: 'customers:/components/1/children/2',
        component: 'Chart',
        reason: 'not-in-table',
      },
    ])
    const types = nodesOf(customers.components).map((node) => node.type)
    expect(types).not.toContain('description-list')
    expect(types).not.toContain('chart')
  })

  test('names each query for the data migration, with the file its body is kept in', () => {
    expect(result.report.leftBehind).toEqual([
      {
        page: 'customers',
        what: 'Query: getCustomers (SqlQueryUnified)',
        file: 'lib/getCustomers.sql',
      },
    ])
  })

  test('counts each page’s structure as written, and creates no template or form', () => {
    expect(result.report.structure[0]).toEqual({
      page: 'customers',
      nodes: 4,
      depth: 2,
      types: { text: 2, container: 1, table: 1 },
    })
    expect(result.report.templates.created).toBe(false)
    expect(result.report.forms).toEqual([])
  })
})

describe('planRetoolClassicPages: new pages only', () => {
  test('refuses a page whose name or path the config holds, and writes the others', () => {
    const result = planned(
      planRetoolClassicPages(crm, {
        pages: [
          { name: 'customers', path: '/' },
          { name: 'details', path: '/clients/detail' },
        ],
      })
    )
    expect(result.report.refused.map(({ page, reason }) => ({ page, reason }))).toEqual([
      { page: 'customers', reason: 'page-name-collision' },
      { page: 'customer-details', reason: 'page-path-collision' },
    ])
    expect(result.pages).toEqual([])
    expect(result.report.unbound).toEqual([])
  })

  test('refuses an export the reader refuses, with its reason', () => {
    const result = planRetoolClassicPages(files({ 'app.yml': 'version: 2' }))
    expect(result.ok ? '' : result.reason).toContain('main.rsx')
  })
})

describe('retoolPageNameOf', () => {
  test.each([
    ['addInventory', 'add-inventory'],
    ['inventory', 'inventory'],
    ['HTMLReport', 'html-report'],
    ['page_2', 'page-2'],
    ['$$$', 'screen'],
  ])('%s is %s', (id, name) => {
    expect(retoolPageNameOf(id)).toBe(name)
  })
})
