/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  endpointPlaceholderViolations,
  routingPlaceholdersOf,
} from './endpoint-placeholder-validation'

describe('routingPlaceholdersOf', () => {
  test('a placeholder inside a path segment after /api/<area>/ or in a query value stands', () => {
    expect(routingPlaceholdersOf('/api/tables/$param.table/records')).toEqual([])
    expect(routingPlaceholdersOf('/api/tables/deals/records/:deal')).toEqual([])
    expect(
      routingPlaceholdersOf('/api/tables/deals/records?filter=$record.id&sort=name:asc')
    ).toEqual([])
  })

  test('a placeholder in /api/ or its area chooses the route', () => {
    expect(routingPlaceholdersOf('/api/$param.area/overview')).toEqual(['$param.area'])
    expect(routingPlaceholdersOf('/api/:area/overview')).toEqual([':area'])
  })

  test('a placeholder before /api/, or in a query parameter name, chooses it too', () => {
    expect(routingPlaceholdersOf('/$param.prefix/api/tables/x')).toEqual(['$param.prefix'])
    expect(routingPlaceholdersOf('/api/tables/x/records?$param.name=1')).toEqual(['$param.name'])
  })
})

describe('endpointPlaceholderViolations', () => {
  test('names the endpoint, the placeholder and where a value may stand', () => {
    const page = {
      name: 'stats',
      components: [
        { type: 'kpi', dataSource: { system: { endpoint: '/api/$param.area/overview' } } },
      ],
    }
    expect(endpointPlaceholderViolations(page, 'page "stats"')).toEqual([
      'page "stats" components[0].dataSource.system.endpoint: "$param.area" sits where it would choose the route ("/api/$param.area/overview"); a filled-in value may stand only inside a path segment after /api/<area>/ or inside a query value',
    ])
  })

  test('reads the page’s own binding and leaves a well-placed value alone', () => {
    const page = {
      name: 'deal',
      dataSource: { system: { endpoint: '/api/tables/deals/records/:deal' } },
      components: [],
    }
    expect(endpointPlaceholderViolations(page, 'page "deal"')).toEqual([])
  })
})
