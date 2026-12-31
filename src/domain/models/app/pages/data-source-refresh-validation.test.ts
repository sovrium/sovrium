/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDataSourcePollIntervals } from './data-source-refresh-validation'

const configWith = (component: Readonly<Record<string, unknown>>) => ({
  pages: [{ name: 'team', path: '/team', components: [component] }],
})

const children = [{ type: 'text', content: '$record.email' }]

const polledRead = { system: { endpoint: '/api/admin/users', pollIntervalMs: 5000 } }

describe('validateDataSourcePollIntervals', () => {
  test("a container's system read refuses pollIntervalMs, naming the re-read alternative", () => {
    const [message, ...rest] = validateDataSourcePollIntervals(
      configWith({ type: 'container', dataSource: polledRead, children })
    )
    expect(rest).toEqual([])
    expect(message).toBe(
      'pages[0].components[0].dataSource.system.pollIntervalMs: a container with a dataSource draws its rows on the server, so nothing re-reads them on an interval — draw the rows as a list with listDisplay.itemTemplate to have them re-read, or delete pollIntervalMs'
    )
  })

  test('a list drawing its rows from children refuses pollIntervalMs, with the list reason', () => {
    const [message] = validateDataSourcePollIntervals(
      configWith({ type: 'list', dataSource: polledRead, children })
    )
    expect(message).toContain('a list drawing its rows from children draws them on the server')
    expect(message).toContain('delete pollIntervalMs')
  })

  test('an item template, a read without an interval, a search list or a table pass', () => {
    const passing = [
      {
        type: 'list',
        dataSource: polledRead,
        listDisplay: { itemTemplate: { title: '$record.email' } },
      },
      { type: 'container', dataSource: { system: { endpoint: '/api/admin/users' } }, children },
      { type: 'container', dataSource: { table: 'deals' }, children },
      { type: 'list', dataSource: { ...polledRead, mode: 'search' }, children },
      { type: 'table', dataSource: polledRead },
    ]
    for (const component of passing) {
      expect(validateDataSourcePollIntervals(configWith(component))).toEqual([])
    }
  })

  test('a nested container is reached, and a config without pages reports nothing', () => {
    const nested = configWith({
      type: 'section',
      children: [{ type: 'container', dataSource: polledRead, children }],
    })
    expect(validateDataSourcePollIntervals(nested)).toHaveLength(1)
    expect(validateDataSourcePollIntervals({})).toEqual([])
  })

  test('a dataSource written as an array declares no interval', () => {
    expect(
      validateDataSourcePollIntervals(
        configWith({ type: 'container', dataSource: [polledRead], children })
      )
    ).toEqual([])
  })
})
