/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isManyToManyField, reciprocalFieldOf } from './many-to-many-reciprocal-service'
import type { App } from '@/domain/models/app'

const link = (name: string, relatedTable: string, reciprocalField?: string) => ({
  id: 9,
  name,
  type: 'relationship',
  relationType: 'many-to-many',
  relatedTable,
  ...(reciprocalField === undefined ? {} : { reciprocalField }),
})

const appOf = (dealFields: readonly unknown[], companyFields: readonly unknown[]) =>
  ({
    name: 'a',
    tables: [
      { id: 1, name: 'deals', fields: dealFields },
      { id: 2, name: 'companies', fields: companyFields },
    ],
  }) as unknown as App

const pair = (app: App) => {
  const deals = app.tables![0]!
  const field = deals.fields.find((candidate) => candidate.name === 'partners')!
  return reciprocalFieldOf(app.tables, deals, field as never)?.name
}

describe('reciprocalFieldOf', () => {
  test('pairs the field the link names, or the field naming it', () => {
    expect(pair(appOf([link('partners', 'companies', 'deals')], [link('deals', 'deals')]))).toBe(
      'deals'
    )
    expect(pair(appOf([link('partners', 'companies')], [link('deals', 'deals', 'partners')]))).toBe(
      'deals'
    )
  })

  test('pairs the only field each way when neither names one', () => {
    expect(pair(appOf([link('partners', 'companies')], [link('deals', 'deals')]))).toBe('deals')
  })

  test('pairs nothing when the other table writes no such link, or two could be meant', () => {
    expect(pair(appOf([link('partners', 'companies')], []))).toBeUndefined()
    expect(
      pair(appOf([link('partners', 'companies')], [link('deals', 'deals'), link('won', 'deals')]))
    ).toBeUndefined()
  })

  test('a field is many-to-many only with a related table and a name', () => {
    expect(isManyToManyField(link('partners', 'companies'))).toBe(true)
    expect(
      isManyToManyField({ ...link('partners', 'companies'), relationType: 'many-to-one' })
    ).toBe(false)
  })
})
