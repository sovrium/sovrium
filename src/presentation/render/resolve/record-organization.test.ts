/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  organizationFilters,
  withOrganization,
  type OrganizationNaming,
} from './record-organization'

const naming = (
  names: Readonly<Record<string, string | null>> | undefined,
  detectedLanguage = 'en'
): OrganizationNaming =>
  ({
    rawPage: { name: 'record', path: '/' },
    app: { name: 'console' },
    db: { boundRecordOperator: { readOrganizationNames: async () => names } },
    detectedLanguage,
  }) as unknown as OrganizationNaming

const record = { id: 1, title: 'Railings', organization_id: 'org-a' }

describe('withOrganization', () => {
  test('names whose the record is', async () => {
    expect(await withOrganization(record, naming({ 'org-a': 'Fylde Ironwork' }))).toEqual({
      ...record,
      _organization: 'Fylde Ironwork',
      _organizationId: 'org-a',
    })
  })

  test('says so of one whose name was erased, in the language of the page', async () => {
    expect(await withOrganization(record, naming({ 'org-a': null }, 'fr'))).toEqual({
      ...record,
      _organization: 'Nom effacé',
      _organizationId: 'org-a',
      _organizationErased: true,
    })
  })

  test('leaves the record as it is where nobody is told, or the names could not be read', async () => {
    const untold = { ...naming({}), db: {} } as OrganizationNaming
    expect(await withOrganization(record, untold)).toBe(record)
    expect(await withOrganization(record, naming(undefined))).toBe(record)
    const alone = { id: 1 }
    expect(await withOrganization(alone, naming({}))).toBe(alone)
  })
})

const PARAM = 'records-filter.organization'

const keptBy = async (
  query: Readonly<Record<string, string>>,
  told: OrganizationNaming
): Promise<unknown> => (await organizationFilters(query, told))?.('records-filter').kept

describe('organizationFilters', () => {
  test('opens on the organisation the address keeps, named', async () => {
    const told = naming({ 'org-a': 'Fylde Ironwork' })
    expect(await keptBy({ [PARAM]: 'org-a' }, told)).toEqual({
      id: 'org-a',
      name: 'Fylde Ironwork',
    })
  })

  test('says "Name erased" of an erased one, and of all of them together', async () => {
    expect(await keptBy({ [PARAM]: 'org-a' }, naming({ 'org-a': null }))).toEqual({
      id: 'org-a',
      name: 'Name erased',
    })
    expect(await keptBy({ [PARAM]: 'erased' }, naming({}))).toEqual({
      id: 'erased',
      name: 'Name erased',
    })
  })

  test('never says a name was erased when the names could not be read', async () => {
    expect(await keptBy({ [PARAM]: 'org-a' }, naming(undefined))).toEqual({
      id: 'org-a',
      name: 'Organisation',
    })
  })

  test('reads no name and keeps none where the address keeps none, or on another channel', async () => {
    const reads: unknown[] = []
    const told = {
      ...naming({}),
      db: {
        boundRecordOperator: {
          readOrganizationNames: async (ids: readonly string[]) => {
            reads.splice(reads.length, 0, ids)
            return {}
          },
        },
      },
    } as unknown as OrganizationNaming
    expect(await keptBy({}, told)).toBeUndefined()
    expect(await keptBy({ [PARAM]: 'erased' }, told)).toEqual({ id: 'erased', name: 'Name erased' })
    expect(reads).toEqual([])
    const filters = await organizationFilters({ 'other.organization': 'org-a' }, told)
    expect(filters?.('records-filter').kept).toBeUndefined()
  })

  test('says its words in the language of the page', async () => {
    const filters = await organizationFilters({}, naming({}, 'fr'))
    expect(filters?.('records-filter').words).toMatchObject({
      all: 'Toutes les organisations',
      nameErased: 'Nom effacé',
      find: 'Trouver une organisation',
    })
  })

  test('offers nothing to a reader who is told of no organisation', async () => {
    const untold = { ...naming({}), db: {} } as OrganizationNaming
    expect(await organizationFilters({ [PARAM]: 'org-a' }, untold)).toBeUndefined()
  })
})
