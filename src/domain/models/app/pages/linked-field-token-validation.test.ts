/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectLinkedFieldTokenWarnings } from './linked-field-token-validation'

const garages = { name: 'garages', fields: [{ name: 'city', type: 'single-line-text' }] }
const garage = { name: 'garage', type: 'relationship', relatedTable: 'garages' }
const lookup = {
  name: 'garage_city',
  type: 'lookup',
  relationshipField: 'garage',
  relatedField: 'city',
}

const app = (fields: readonly unknown[], pages: readonly unknown[]) => ({
  tables: [garages, { name: 'claims', fields }],
  pages,
})

const claimPage = {
  name: 'claim',
  path: '/claims/:id',
  dataSource: { table: 'claims', mode: 'single', param: 'id' },
  components: [{ type: 'text', content: 'In $record.garage.city' }],
}

describe('collectLinkedFieldTokenWarnings', () => {
  test('names the page, the token and the lookup to declare', () => {
    expect(collectLinkedFieldTokenWarnings(app([garage], [claimPage]))).toEqual([
      {
        path: 'components[0].content',
        message:
          'pages[0] (/claims/:id), components[0].content: `$record.garage.city` prints nothing, since `garage` holds the id of a `garages` record and no other field; declare a lookup on `claims` (relationshipField `garage`, relatedField `city`) and write `$record.<lookup>`',
      },
    ])
  })

  test('names the lookup the table already declares', () => {
    const [warning] = collectLinkedFieldTokenWarnings(app([garage, lookup], [claimPage]))
    expect(warning?.message).toContain('write `$record.garage_city`, the lookup of `claims`')
  })

  test('names a page by its first path where it has one per language', () => {
    const page = { ...claimPage, path: { en: '/claims/:id', fr: '/sinistres/:id' } }
    const [warning] = collectLinkedFieldTokenWarnings(app([garage], [page]))
    expect(warning?.message).toContain('(/claims/:id)')
  })

  test('says nothing of a config without such a token, or that is not one', () => {
    const page = { ...claimPage, components: [{ type: 'text', content: '$record.garage' }] }
    expect(collectLinkedFieldTokenWarnings(app([garage], [page]))).toEqual([])
    expect(collectLinkedFieldTokenWarnings(undefined)).toEqual([])
    expect(collectLinkedFieldTokenWarnings({ pages: ['x'] })).toEqual([])
  })
})
