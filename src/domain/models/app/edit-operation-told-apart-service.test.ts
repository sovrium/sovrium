/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { entityCalled, readAppParts, resolveEntity } from './edit-operation-app-parts-service'

const linkTo = (relatedTable: string, relationType = 'many-to-one') => ({
  name: relatedTable,
  type: 'relationship',
  relatedTable,
  relationType,
})

const table = (
  name: string,
  label: string,
  labelPlural: string,
  fields: readonly unknown[] = []
) => ({ name, label, labelPlural, fields: [{ name: 'what', type: 'single-line-text' }, ...fields] })

const page = (name: string, title: string, listed: string) => ({
  name,
  path: `/${name}`,
  meta: { title },
  components: [{ type: 'table', dataSource: { table: listed } }],
})

const QUOTES = table('quotes', 'Quote', 'Quotes')
const INVOICES = table('invoices', 'Invoice', 'Invoices')
const QUOTE_LINES = table('quote_lines', 'Line', 'Lines', [linkTo('quotes')])
const INVOICE_LINES = table('invoice_lines', 'Line', 'Lines', [linkTo('invoices')])

const displaysOf = (app: unknown): readonly string[] =>
  readAppParts(app).entities.map(({ display }) => display)

describe('kinds of thing shown under the same name', () => {
  const APP = { tables: [QUOTES, QUOTE_LINES, INVOICES, INVOICE_LINES] }

  test('are called by the kind of thing each belongs to, for one and for several', () => {
    expect(displaysOf(APP)).toEqual(['Quotes', 'Lines of Quotes', 'Invoices', 'Lines of Invoices'])
    expect(readAppParts(APP).entities[1]?.label).toBe('Line of Quotes')
  })

  test('are found by that name, and offered both under the one they share', () => {
    const parts = readAppParts(APP)
    expect(resolveEntity(parts, 'the lines of invoices')).toMatchObject({
      entity: { name: 'invoice_lines' },
    })
    expect(resolveEntity(parts, 'quote_lines')).toMatchObject({ entity: { name: 'quote_lines' } })
    expect(resolveEntity(parts, 'Lines')).toEqual({
      suggestions: ['Lines of Quotes', 'Lines of Invoices'],
    })
    expect(entityCalled(parts, 'Line')).toBeDefined()
  })

  test('are called by the page that lists them when they link to nothing', () => {
    const tables = [table('shop_notes', 'Note', 'Notes'), table('site_notes', 'Note', 'Notes')]
    const pages = [page('shop', 'Shop', 'shop_notes'), page('site', 'Building site', 'site_notes')]
    expect(displaysOf({ tables, pages })).toEqual(['Notes of Shop', 'Notes of Building site'])
  })

  test('are called as they are stored when nothing else tells them apart', () => {
    const tables = [
      QUOTES,
      QUOTE_LINES,
      table('old_quote_lines', 'Line', 'Lines', [linkTo('quotes')]),
    ]
    expect(displaysOf({ tables })).toEqual(['Quotes', 'Quote lines', 'Old quote lines'])
    const loose = [
      table('red_tags', 'Tag', 'Tags', [linkTo('quotes', 'many-to-many')]),
      table('blue_tags', 'Tag', 'Tags'),
    ]
    expect(displaysOf({ tables: [QUOTES, ...loose] })).toEqual(['Quotes', 'Red tags', 'Blue tags'])
  })

  test('are said in French in an app that opens in French', () => {
    const app = {
      languages: { default: 'fr', translations: { fr: { x: 'x' } } },
      tables: [
        table('devis', 'Devis', 'Devis'),
        table('factures', 'Facture', 'Factures'),
        table('lignes_devis', 'Ligne', 'Lignes', [linkTo('devis')]),
        table('lignes_factures', 'Ligne', 'Lignes', [linkTo('factures')]),
      ],
    }
    expect(displaysOf(app).slice(2)).toEqual(['Lignes de Devis', 'Lignes de Factures'])
    expect(resolveEntity(readAppParts(app), 'les lignes des factures')).toMatchObject({
      entity: { name: 'lignes_factures' },
    })
  })

  test('leave every other name as the app shows it', () => {
    expect(displaysOf({ tables: [QUOTES, QUOTE_LINES] })).toEqual(['Quotes', 'Lines'])
  })
})
