/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  conditionKey,
  conditionsInBag,
  pageConditionsInBag,
} from './shared-filter-condition-service'

describe('conditionsInBag', () => {
  test('splits conditions from params, in the records API vocabulary', () => {
    expect(
      conditionsInBag({
        [conditionKey('eq', 'stage')]: 'lead',
        [conditionKey('in', 'owner')]: 'Ines,Marc',
        [conditionKey('lte', 'amount')]: '',
        q: 'audit',
      })
    ).toEqual({
      conditions: [
        { field: 'stage', operator: 'equals', value: 'lead' },
        { field: 'owner', operator: 'in', value: ['Ines', 'Marc'] },
      ],
      params: { q: 'audit' },
    })
  })

  test('drops a malformed condition key rather than sending it as a param', () => {
    expect(conditionsInBag({ '@nope:stage': 'x', '@eq': 'y' })).toEqual({
      conditions: [],
      params: {},
    })
  })
})

describe('pageConditionsInBag', () => {
  test('reads conditions in the page vocabulary, splitting list operators', () => {
    expect(
      pageConditionsInBag({
        [conditionKey('eq', 'isSet')]: 'false',
        [conditionKey('between', 'amount')]: '10,20',
        [conditionKey('gte', 'date')]: '',
        q: 'audit',
      })
    ).toEqual([
      { field: 'isSet', operator: 'eq', value: 'false' },
      { field: 'amount', operator: 'between', value: ['10', '20'] },
    ])
  })

  test('drops an operator the page vocabulary does not hold', () => {
    expect(pageConditionsInBag({ '@nope:stage': 'x', '@eq': 'y' })).toEqual([])
  })
})
