/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { linkedFieldTokensIn, withoutLinkedFieldTokens } from './linked-field-token-service'
import { substituteRecordVars } from './substitute-record-vars'

const tables = [
  {
    name: 'garages',
    fields: [{ name: 'garage_name', type: 'single-line-text' }, { name: 'city' }, { name: 'raw' }],
  },
  {
    name: 'claims',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'garage', type: 'relationship', relatedTable: 'garages' },
      { name: 'handler', type: 'user' },
      { name: 'address', type: 'json' },
    ],
  },
  { name: 'visits', fields: [{ name: 'garage', type: 'single-line-text' }, { name: 'note' }] },
]

const claimPage = (...components: readonly unknown[]) => ({
  path: '/claims/:id',
  dataSource: { table: 'claims', mode: 'single', param: 'id' },
  components,
})

const drawn = <P>(page: P, params: Readonly<Record<string, string>> = {}): P =>
  withoutLinkedFieldTokens(page, linkedFieldTokensIn(page, { tables, params }))

const text = (content: string) => ({ type: 'text', content })

const list = (table: string) => ({
  type: 'list',
  dataSource: { table },
  children: [text('$record.garage.city')],
})

const contentOf = (page: ReturnType<typeof claimPage>) =>
  (page.components[0] as { content: string }).content

const printed = (content: string) =>
  substituteRecordVars(contentOf(drawn(claimPage(text(content)))), { title: 'Hail', garage: 1 })

describe('linkedFieldTokensIn', () => {
  test('finds a field named through a link, with its place and its table', () => {
    expect(
      linkedFieldTokensIn(claimPage(text('In $record.garage.city today')), { tables })
    ).toEqual([
      {
        path: 'components[0].content',
        token: '$record.garage.city',
        binding: { table: 'claims' },
        link: 'garage',
        relatedTable: 'garages',
        field: 'city',
      },
    ])
  })

  test.each([
    ['a word that names no field of the linked table', 'File $record.garage.pdf'],
    ['a word after a field that is no link', 'File $record.title.pdf'],
    ['a key of the value itself', '$record.address.city'],
    ['a person', '$record.handler.city'],
    ['the stored value', '$record.garage.raw'],
    ['the link alone', '$record.garage'],
    ['an escaped token', String.raw`\$record.garage.city`],
    ['another namespace', '$step.garage.city'],
  ])('leaves %s', (_, content) => {
    expect(linkedFieldTokensIn(claimPage(text(content)), { tables })).toEqual([])
  })

  test('finds nothing on a page with no record', () => {
    const page = { path: '/', components: [text('$record.garage.city')] }
    expect(linkedFieldTokensIn(page, { tables })).toEqual([])
  })

  test('reads each place against the table of its nearest binding', () => {
    const page = { path: '/', components: [list('claims'), list('visits')] }
    expect(linkedFieldTokensIn(page, { tables }).map(({ path }) => path)).toEqual([
      'components[0].children[0].content',
    ])
  })

  test('reads nothing against a table where a row endpoint or an unnamed repeat gives the record', () => {
    const children = [text('$record.garage.city')]
    const page = claimPage(
      { type: 'list', dataSource: { system: { endpoint: '/api/x' } }, children },
      { type: 'container', repeat: { record: 'address' }, children }
    )
    expect(linkedFieldTokensIn(page, { tables })).toEqual([])
  })

  test('still reads the page record inside a repeat that names its element', () => {
    const repeated = {
      type: 'container',
      repeat: { record: 'address', as: 'line' },
      children: [text('$record.garage.city')],
    }
    expect(linkedFieldTokensIn(claimPage(repeated), { tables })).toHaveLength(1)
  })

  test('takes the table of a collection page, and one the address names', () => {
    const components = [text('$record.garage.city')]
    const collection = { path: '/c/:slug', collection: { table: 'claims' }, components }
    expect(linkedFieldTokensIn(collection, { tables })).toHaveLength(1)
    const routed = { path: '/t/:table', dataSource: { table: '$param.table' }, components }
    expect(linkedFieldTokensIn(routed, { tables, params: { table: 'claims' } })).toHaveLength(1)
    expect(linkedFieldTokensIn(routed, { tables })).toEqual([])
  })

  test('reads a template where a page places it, once per placement', () => {
    const templates = [
      {
        name: 'loop',
        type: 'container',
        children: [text('$record.garage.city'), { component: 'loop' }],
      },
    ]
    const page = claimPage({ component: 'loop' })
    expect(linkedFieldTokensIn(page, { tables, templates }).map(({ path }) => path)).toEqual([
      'components[0].children[0].content',
    ])
  })
})

describe('withoutLinkedFieldTokens', () => {
  test('prints nothing in its place and names the field nowhere', () => {
    const page = drawn(claimPage(text('City: $record.garage.city')))
    expect(JSON.stringify(page)).not.toContain('city')
    expect(printed('City: $record.garage.city')).toBe('City: ')
    expect(printed('City: $record.garage.city.raw.')).toBe('City: .')
  })

  test('reads the other candidates of a fallback chain', () => {
    expect(printed('$record.garage.city|$record.title')).toBe('Hail')
    expect(printed('$record.title|$record.garage.city')).toBe('Hail')
  })

  test('leaves every other text and component as it is', () => {
    const untouched = text('File $record.title.pdf')
    const page = claimPage(text('$record.garage.city'), untouched)
    expect(drawn(page).components[1]).toBe(untouched)
    expect(printed('File $record.title.pdf')).toBe('File Hail.pdf')
    const plain = claimPage(untouched)
    expect(drawn(plain)).toBe(plain)
  })

  test('replaces only the tokens it is given', () => {
    const page = claimPage(text('$record.garage.city'), text('$record.garage.garage_name'))
    const [city] = linkedFieldTokensIn(page, { tables })
    expect(withoutLinkedFieldTokens(page, city === undefined ? [] : [city]).components[1]).toBe(
      page.components[1]
    )
  })
})
