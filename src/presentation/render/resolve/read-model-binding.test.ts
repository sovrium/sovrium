/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UNAUTHORIZED } from './data-source-contracts'
import { bindReadModels, type ReadModelBindingInput } from './read-model-binding'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

const ADA = { userId: 'u-ada', role: 'member', isUnrestricted: false } as unknown as SessionInfo

const inputOf = (more: Partial<ReadModelBindingInput> = {}): ReadModelBindingInput => ({
  app: {},
  routeParams: { client: '12' },
  session: ADA,
  cookies: undefined,
  db: { fetchUserAssignments: () => Promise.resolve([]) },
  ...more,
})

const pageOf = (...components: readonly unknown[]): Page =>
  ({ name: 'p', path: '/clients/:client', components }) as unknown as Page

const sourceOf = (page: Page | typeof UNAUTHORIZED, at = 0): Record<string, unknown> =>
  ((page as Page).components?.[at] as unknown as { dataSource: Record<string, unknown> }).dataSource

describe('bindReadModels', () => {
  test('a grid: its read model’s read, the path segment and the reader resolved as query values', async () => {
    const grid = {
      type: 'table',
      dataSource: {
        readModel: 'client-invoices-of',
        params: { client: '$param.client', owner: '$currentUser.id', status: 'unpaid' },
      },
    }
    const bound = await bindReadModels(pageOf(grid), inputOf())
    expect(sourceOf(bound)).toEqual({
      readModel: 'client-invoices-of',
      system: {
        endpoint: '/api/read-models/client-invoices-of?client=12&owner=u-ada&status=unpaid',
        rowsKey: 'rows',
      },
    })
    // It pages by the page the read model's own read answers.
    expect(((bound as Page).components?.[0] as { pagination?: unknown }).pagination).toEqual({
      pageSize: 20,
    })
  })

  test('a grid that declares its pagination keeps it', async () => {
    const grid = {
      type: 'table',
      dataSource: { readModel: 'open-invoices' },
      pagination: { pageSize: 5 },
    }
    const bound = await bindReadModels(pageOf(grid), inputOf())
    expect(((bound as Page).components?.[0] as { pagination?: unknown }).pagination).toEqual({
      pageSize: 5,
    })
  })

  test('a figure reads the named column of the first row; a chart every row one read answers', async () => {
    const figure = { type: 'kpi', dataSource: { readModel: 'receivables', value: 'unpaid_total' } }
    const chart = { type: 'chart', dataSource: { readModel: 'revenue-by-month' } }
    const bound = await bindReadModels(pageOf(figure, chart), inputOf())
    expect(sourceOf(bound, 0)['system']).toEqual({
      endpoint: '/api/read-models/receivables',
      rowsKey: 'rows',
      valuePath: 'rows.0.unpaid_total',
    })
    expect(sourceOf(bound, 1)['system']).toEqual({
      endpoint: '/api/read-models/revenue-by-month?limit=100',
      rowsKey: 'rows',
    })
  })

  test('a param value stays one query value, whatever the address held', async () => {
    const grid = { type: 'table', dataSource: { readModel: 'm', params: { c: '$param.client' } } }
    const bound = await bindReadModels(
      pageOf(grid),
      inputOf({ routeParams: { client: '1&owner=other' } })
    )
    expect((sourceOf(bound)['system'] as { endpoint: string }).endpoint).toBe(
      '/api/read-models/m?c=1%26owner%3Dother'
    )
  })

  test('a binding nested in a container, a breakpoint or a row template is bound too', async () => {
    const nested = { type: 'kpi', dataSource: { readModel: 'receivables', value: 'total' } }
    const page = pageOf({
      type: 'container',
      children: [nested],
      responsive: { md: { children: [nested] } },
    })
    const bound = (await bindReadModels(page, inputOf())) as Page
    const host = bound.components?.[0] as unknown as {
      children: { dataSource: { system?: unknown } }[]
      responsive: { md: { children: { dataSource: { system?: unknown } }[] } }
    }
    expect(host.children[0]?.dataSource.system).toBeDefined()
    expect(host.responsive.md.children[0]?.dataSource.system).toBeDefined()
  })

  test('a param naming the reader answers a request without a session as its page’s 401', async () => {
    const grid = {
      type: 'table',
      dataSource: { readModel: 'mine', params: { owner: '$currentUser.id' } },
    }
    expect(await bindReadModels(pageOf(grid), inputOf({ session: undefined }))).toBe(UNAUTHORIZED)
  })

  test('a value that cannot be resolved refuses the binding: it reads nothing', async () => {
    const missing = {
      type: 'table',
      dataSource: { readModel: 'm', params: { c: '$param.other' } },
    }
    const unknown = {
      type: 'table',
      dataSource: { readModel: 'm', params: { c: '$currentUser.nope' } },
    }
    const bound = await bindReadModels(pageOf(missing, unknown), inputOf())
    expect((sourceOf(bound, 0)['system'] as { endpoint: string }).endpoint).toBe('/api/refused/..')
    expect((sourceOf(bound, 1)['system'] as { endpoint: string }).endpoint).toBe('/api/refused/..')
  })

  test('a page with no read-model binding comes back by reference', async () => {
    const page = pageOf({ type: 'table', dataSource: { table: 'deals' } }, { type: 'text' })
    expect(await bindReadModels(page, inputOf())).toBe(page)
  })

  test('a component placed in a named slot is bound as one among children is', async () => {
    const figure = { type: 'kpi', dataSource: { readModel: 'receivables', value: 'unpaid_total' } }
    const listed = {
      type: 'list',
      dataSource: { readModel: 'my-tasks', params: { owner: '$currentUser.id' } },
    }
    const card = { type: 'card', action: figure, footer: [listed] }
    const bound = (await bindReadModels(pageOf(card), inputOf())) as Page
    const host = bound.components?.[0] as unknown as {
      action: { dataSource: Record<string, unknown> }
      footer: readonly { dataSource: Record<string, unknown> }[]
    }
    expect(host.action.dataSource['system']).toBeDefined()
    expect(host.footer[0]?.dataSource['system']).toEqual({
      endpoint: '/api/read-models/my-tasks?limit=100&owner=u-ada',
      rowsKey: 'rows',
    })
  })

  test('a slot needing the reader answers the page 401 without a session', async () => {
    const listed = {
      type: 'list',
      dataSource: { readModel: 'my-tasks', params: { owner: '$currentUser.id' } },
    }
    const card = { type: 'card', footer: [listed] }
    expect(await bindReadModels(pageOf(card), inputOf({ session: undefined }))).toBe(UNAUTHORIZED)
  })
})
