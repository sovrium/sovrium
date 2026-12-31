/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app/app'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import {
  nodeAtShellPlace,
  resolvedStarterPage,
  isShellPage,
  sharedShellOf,
  showsOwnTable,
  starterPageFor,
  starterPagePath,
  starterSheetId,
} from './starter-page-service'
import { planTables } from './table-mapper-service'
import { adaptTabularGrid } from './tabular-adapter-service'

const contacts = planTables(
  adaptTabularGrid('csv', 'contacts', [
    ['Full name', 'Email', 'Signed up'],
    ['Inès Moreau', 'ines@northwind.example', '2026-03-14'],
  ]).base,
  { tool: 'csv', into: EMPTY_APP }
).tables[0]!

describe('starterPageFor', () => {
  test('answers /<table> with a heading, a grid of the imported fields and a derived sheet', () => {
    const page = starterPageFor(contacts)
    expect(page).toEqual({
      name: 'contacts',
      path: '/contacts',
      access: 'authenticated',
      meta: { title: 'contacts' },
      components: [
        { type: 'text', element: 'h1', content: 'contacts' },
        {
          type: 'table',
          dataSource: { table: 'contacts' },
          columns: [
            { field: 'full_name', label: 'Full name' },
            { field: 'email', label: 'Email' },
            { field: 'signed_up', label: 'Signed up' },
          ],
          onRowClick: { action: 'openSheet', component: 'contacts-record' },
        },
        { type: 'sheet', id: 'contacts-record', dataSource: { table: 'contacts' }, canEdit: true },
      ],
    })
  })

  test('reads a grid view when one is named', () => {
    const page = starterPageFor(contacts, { gridView: 'all_contacts' })
    expect(JSON.stringify(page['components'])).toContain(
      '"dataSource":{"table":"contacts","view":"all_contacts"}'
    )
  })

  test('decodes as a page of the app that holds its table', () => {
    const app = {
      name: 'northwind',
      tables: [contacts.entry],
      pages: [starterPageFor(contacts)],
    }
    expect(Schema.is(AppSchema)(Schema.decodeUnknownSync(AppSchema)(app))).toBe(true)
  })

  test('names its path and sheet after the table', () => {
    expect(starterPagePath({ name: 'crm_deals' })).toBe('/crm_deals')
    expect(starterSheetId({ name: 'crm_deals' })).toBe('crm_deals-record')
  })
})

type ConfigEntryLike = Readonly<Record<string, unknown>>

describe('the shared shell', () => {
  const shell = { ref: './_shell.yaml', at: 0 }

  test('a starter page includes the shell at its place, and resolves it back', () => {
    const page = starterPageFor(contacts, { shell })
    const components = page['components'] as readonly unknown[]
    expect(components[0]).toEqual({ $ref: './_shell.yaml' })
    expect(components).toHaveLength(4)
    const resolved = resolvedStarterPage(page, { ...shell, content: { type: 'sidebar' } })
    expect((resolved['components'] as readonly unknown[])[0]).toEqual({ type: 'sidebar' })
  })

  test('is the first $ref every page showing a table includes at the same place', () => {
    expect(
      sharedShellOf([
        { showsTable: true, refs: [shell, { ref: './_a.yaml', at: 2 }] },
        { showsTable: false, refs: [] },
        { showsTable: true, refs: [{ ref: './_b.yaml', at: 2 }, shell] },
      ])
    ).toEqual(shell)
  })

  test('a nested shell brings its frame: the containers down to it, the starter inside', () => {
    const nested = {
      ref: './_shell.yaml',
      at: 0,
      frame: [{ at: 0, type: 'container', props: { className: 'flex h-screen' } }],
    }
    const page = starterPageFor(contacts, { shell: nested })
    const components = page['components'] as readonly ConfigEntryLike[]
    expect(components).toHaveLength(1)
    expect(components[0]?.['type']).toBe('container')
    expect(components[0]?.['props']).toEqual({ className: 'flex h-screen' })
    expect(components[0]?.['element']).toBeUndefined()
    const children = components[0]?.['children'] as readonly unknown[]
    expect(children[0]).toEqual({ $ref: './_shell.yaml' })
    expect(JSON.stringify(children.slice(1))).toContain('"contacts"')
    expect(nodeAtShellPlace(components, nested)).toEqual({ $ref: './_shell.yaml' })
    const resolved = resolvedStarterPage(page, { ...nested, content: { type: 'sidebar' } })
    expect(nodeAtShellPlace(resolved['components'] as readonly unknown[], nested)).toEqual({
      type: 'sidebar',
    })
  })

  test('a nested shell is shared only under the same containers', () => {
    const frame = [{ at: 0, type: 'container', props: { className: 'a' } }]
    const nested = { ref: './_shell.yaml', at: 0, frame }
    expect(
      sharedShellOf([
        { showsTable: true, refs: [nested] },
        { showsTable: true, refs: [{ ...nested, frame: [...frame] }] },
      ])
    ).toEqual(nested)
    expect(
      sharedShellOf([
        { showsTable: true, refs: [nested] },
        {
          showsTable: true,
          refs: [{ ...nested, frame: [{ ...frame[0]!, props: { className: 'b' } }] }],
        },
      ])
    ).toBeUndefined()
  })

  test('is none when the table pages share none, or none shows a table', () => {
    expect(
      sharedShellOf([
        { showsTable: true, refs: [shell] },
        { showsTable: true, refs: [{ ref: './_shell.yaml', at: 1 }] },
      ])
    ).toBeUndefined()
    expect(sharedShellOf([{ showsTable: false, refs: [shell] }])).toBeUndefined()
  })

  test('a table page drawn bare, with no partial at all, neither shares nor refuses the shell', () => {
    expect(
      sharedShellOf([
        { showsTable: true, refs: [shell] },
        { showsTable: true, refs: [] },
        { showsTable: true, refs: [shell] },
      ])
    ).toEqual(shell)
    expect(isShellPage({ showsTable: true, refs: [] })).toBe(false)
    expect(isShellPage({ showsTable: true, refs: [shell] })).toBe(true)
  })

  test('a page shows a table when any nested dataSource names one of the config tables', () => {
    const tables = new Set(['companies'])
    const page = {
      components: [{ type: 'container', children: [{ dataSource: { table: 'companies' } }] }],
    }
    expect(showsOwnTable(page, tables)).toBe(true)
    expect(showsOwnTable({ components: [{ dataSource: { table: 'other' } }] }, tables)).toBe(false)
  })
})
