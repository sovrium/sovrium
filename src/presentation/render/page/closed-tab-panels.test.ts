/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withAddressedPanelsOnly } from './closed-tab-panels'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

const summary = { type: 'text', content: 'Studio Brun' }
const briefs = { type: 'list', dataSource: { table: 'briefs' } }
const owner = { type: 'card', dataSource: { table: 'owners', mode: 'single' } }
const mine = {
  type: 'list',
  dataSource: {
    table: 'briefs',
    filter: [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }],
  },
}
const statusPicker = {
  type: 'form',
  children: [
    { type: 'select', name: 'status', optionsFrom: { table: '$param.kind', field: 'status' } },
  ],
}
const lea = { userId: 'u-lea' } as unknown as SessionInfo

const accountPage = (defaultTab: string, children: readonly unknown[] = [summary, briefs]): Page =>
  ({
    name: 'account',
    path: '/account',
    query: { tab: { default: 'summary', enum: ['summary', 'briefs', 'owner'] } },
    components: [
      {
        type: 'tabs',
        defaultTab,
        panels: children.map((_, index) => ({ id: ['summary', 'briefs', 'owner'][index] })),
        children,
      },
    ],
  }) as unknown as Page

const childrenOf = (page: Page): readonly unknown[] =>
  (page.components?.[0] as { readonly children: readonly unknown[] }).children

describe('withAddressedPanelsOnly', () => {
  test('keeps the open panel of an addressed tab set and empties the others', () => {
    const page = withAddressedPanelsOnly(
      accountPage('$query.tab'),
      { tab: 'summary' },
      undefined,
      lea
    )
    expect(childrenOf(page)).toEqual([summary, { type: 'container' }])
  })

  test('the address names the open panel', () => {
    const page = withAddressedPanelsOnly(
      accountPage('$query.tab'),
      { tab: 'briefs' },
      undefined,
      lea
    )
    expect(childrenOf(page)).toEqual([{ type: 'container' }, briefs])
  })

  test('a panel whose content decides the status keeps its place', () => {
    const page = withAddressedPanelsOnly(
      accountPage('$query.tab', [summary, briefs, owner]),
      { tab: 'summary' },
      undefined,
      lea
    )
    expect(childrenOf(page)).toEqual([summary, { type: 'container' }, owner])
  })

  test('a tab set a page export draws keeps every panel', () => {
    const exported = accountPage('$query.tab')
    const tabs = { ...(exported.components?.[0] as object), _exportNodeId: 'n1' }
    const page = withAddressedPanelsOnly(
      { ...exported, components: [tabs] } as unknown as Page,
      { tab: 'summary' },
      undefined,
      lea
    )
    expect(childrenOf(page)).toEqual([summary, briefs])
  })

  test('a tab set whose default tab is a literal ships every panel', () => {
    const page = withAddressedPanelsOnly(accountPage('summary'), { tab: 'summary' }, undefined, lea)
    expect(childrenOf(page)).toEqual([summary, briefs])
  })

  test('a closed panel naming the reader keeps its place for a visitor: her 401 is the same on every tab', () => {
    const page = withAddressedPanelsOnly(
      accountPage('$query.tab', [summary, mine]),
      { tab: 'summary' },
      undefined,
      undefined
    )
    expect(childrenOf(page)).toEqual([summary, mine])
  })

  test('a closed panel naming the reader is not read for a signed-in reader', () => {
    const page = withAddressedPanelsOnly(
      accountPage('$query.tab', [summary, mine]),
      { tab: 'summary' },
      undefined,
      lea
    )
    expect(childrenOf(page)).toEqual([summary, { type: 'container' }])
  })

  test('a closed panel whose options come from a table the address names keeps its place', () => {
    const page = withAddressedPanelsOnly(
      accountPage('$query.tab', [summary, statusPicker]),
      { tab: 'summary' },
      undefined,
      lea
    )
    expect(childrenOf(page)).toEqual([summary, statusPicker])
  })
})
