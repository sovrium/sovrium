/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  adaptWebflowSnapshot,
  WEBFLOW_COLLECTIONS_PATH,
  webflowColorOf,
} from './webflow-cms-adapter-service'

const ASSET = `assets/${'c'.repeat(64)}.jpg`

const schema = {
  id: 'colGuide',
  displayName: 'Guide Entries',
  fields: [
    { id: 'f1', type: 'PlainText', displayName: 'Entry Title', slug: 'name' },
    { id: 'f2', type: 'Image', displayName: 'Image', slug: 'image' },
    {
      id: 'f3',
      type: 'Reference',
      displayName: 'Related',
      slug: 'related',
      validations: { collectionId: 'colGuide' },
    },
    {
      id: 'f4',
      type: 'MultiReference',
      displayName: 'Mentioned',
      slug: 'mentioned',
      validations: { collectionId: 'colGuide' },
    },
    {
      id: 'f5',
      type: 'Option',
      displayName: 'Kind',
      slug: 'kind',
      validations: { options: [{ name: 'Gadget', id: 'opt1' }] },
    },
    { id: 'f6', type: 'Color', displayName: 'Colour', slug: 'colour' },
    { id: 'f7', type: 'User', displayName: 'Author', slug: 'author' },
  ],
}

const files = new Map<string, unknown>([
  [WEBFLOW_COLLECTIONS_PATH, { collections: [{ id: 'colGuide', displayName: 'Guide Entries' }] }],
  ['raw/collections/colGuide/schema.json', schema],
  [
    'raw/collections/colGuide/items-0002.json',
    { items: [{ id: 'item2', fieldData: { name: 'Second', colour: 'nope' } }] },
  ],
  [
    'raw/collections/colGuide/items-0001.json',
    {
      items: [
        {
          id: 'item1',
          createdOn: '2026-09-01T09:00:00.000Z',
          fieldData: {
            name: 'Canoe',
            image: { fileId: 'file1', url: 'https://cdn.example/a/canoe.jpg', alt: '' },
            related: 'item2',
            mentioned: ['item2'],
            kind: 'opt1',
            colour: 'rgba(30,144,255,0.5)',
            author: 'Person_42',
          },
        },
      ],
    },
  ],
  ['raw/sovrium-attachments.json', [{ source: 'file1', filename: 'canoe.jpg', asset: ASSET }]],
])

describe('adaptWebflowSnapshot', () => {
  const read = adaptWebflowSnapshot({ siteId: 'site1', files })
  const [table] = read.base.tables

  test('reads one table per collection, its items in page order, keyed by item id', () => {
    expect(read.base.tool).toBe('webflow')
    expect(table?.name).toBe('Guide Entries')
    expect(table?.records.map((record) => record.sourceId)).toEqual(['item1', 'item2'])
    expect(read.identities).toEqual({ colGuide: 'source-id' })
  })

  test('keeps the source types and translates link and option settings', () => {
    const related = table?.fields.find((field) => field.sourceId === 'related')
    expect(related).toMatchObject({
      sourceType: 'Reference',
      options: { linkedTableId: 'colGuide' },
    })
    const kind = table?.fields.find((field) => field.sourceId === 'kind')
    expect(kind?.options).toEqual({ choices: [{ name: 'Gadget' }] })
    expect(table?.fields.find((field) => field.sourceId === 'name')?.primary).toBe(true)
  })

  test('reads references, options, files, colours and users', () => {
    const values = table?.records[0]?.values ?? {}
    expect(values['related']).toEqual({ kind: 'link', table: 'colGuide', record: 'item2' })
    expect(values['mentioned']).toEqual([{ kind: 'link', table: 'colGuide', record: 'item2' }])
    expect(values['kind']).toBe('Gadget')
    expect(values['image']).toEqual({ kind: 'attachment', filename: 'canoe.jpg', asset: ASSET })
    expect(values['colour']).toBe('#1e90ff')
    expect(values['author']).toBe('Person_42')
    expect(table?.records[1]?.values['colour']).toBeUndefined()
  })

  test('reports a dropped transparency and a colour it could not write', () => {
    expect(read.notes?.map((note) => note.reason)).toEqual([
      expect.stringContaining('rgba(30,144,255,0.5)'),
      expect.stringContaining('nope'),
    ])
  })
})

describe('webflowColorOf', () => {
  test('writes every CSS colour shape a colour field can hold as #rrggbb', () => {
    expect(webflowColorOf('#1E90FF')).toEqual({ hex: '#1e90ff', alphaDropped: false })
    expect(webflowColorOf('#abc')).toEqual({ hex: '#aabbcc', alphaDropped: false })
    expect(webflowColorOf('#000000ff')).toEqual({ hex: '#000000', alphaDropped: false })
    expect(webflowColorOf('#00000080')).toEqual({ hex: '#000000', alphaDropped: true })
    expect(webflowColorOf('rgb(255, 0, 16)')).toEqual({ hex: '#ff0010', alphaDropped: false })
    expect(webflowColorOf('rgba(0,0,0,0.5)')).toEqual({ hex: '#000000', alphaDropped: true })
    expect(webflowColorOf('tomato')).toBeUndefined()
  })
})
