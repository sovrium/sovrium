/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveReaderReferences } from './reader-reference-pass'
import type { Page } from '@/domain/models/app/pages'

const READER = { userId: 'u-42', role: 'member', email: 'ines@harbor.example' }

const pageOf = (components: readonly unknown[]): Page =>
  ({ name: 'Home', path: '/', components }) as unknown as Page

const gated = (record: unknown) => ({ type: 'button', visibility: { record } })

const sidebarWith = (query: Readonly<Record<string, unknown>>) => ({
  type: 'sidebar',
  groups: [
    {
      label: 'My apps',
      source: { endpoint: '/api/tables/apps/records', labelKey: 'name', query },
    },
  ],
})

const firstComponent = (page: Page): Record<string, unknown> =>
  (page.components as unknown as Record<string, unknown>[])[0]!

describe('resolveReaderReferences — record gates', () => {
  test('an operand naming the reader becomes their own value', () => {
    const page = resolveReaderReferences(
      pageOf([gated({ field: 'owner', eq: '$currentUser.id' })]),
      READER
    )
    expect(firstComponent(page)['visibility']).toEqual({ record: { field: 'owner', eq: 'u-42' } })
  })

  test('with no reader the gate matches no record — never an empty value', () => {
    const page = resolveReaderReferences(
      pageOf([gated({ field: 'owner', eq: '$currentUser.id' })]),
      undefined
    )
    expect(firstComponent(page)['visibility']).toEqual({ record: { field: 'owner', in: [] } })
  })

  test('a gate inverted on the reader is closed too, not opened, for an anonymous visitor', () => {
    const page = resolveReaderReferences(
      pageOf([gated({ field: 'owner', neq: '$currentUser.id' })]),
      undefined
    )
    expect(firstComponent(page)['visibility']).toEqual({ record: { field: 'owner', in: [] } })
  })

  test('a list operand resolves entry by entry; a gate in props is resolved too', () => {
    const page = resolveReaderReferences(
      pageOf([
        {
          type: 'button',
          props: { visibility: { record: { field: 'owner', in: ['$currentUser.id', 'team'] } } },
        },
      ]),
      READER
    )
    expect(firstComponent(page)['props']).toEqual({
      visibility: { record: { field: 'owner', in: ['u-42', 'team'] } },
    })
  })

  test('a page naming no reader comes back by reference', () => {
    const page = pageOf([gated({ field: 'status', eq: 'open' })])
    expect(resolveReaderReferences(page, READER)).toBe(page)
  })
})

describe('resolveReaderReferences — sidebar sources', () => {
  test('a query value naming the reader is written in for them', () => {
    const page = resolveReaderReferences(
      pageOf([sidebarWith({ filter: 'owner:$currentUser.id' })]),
      READER
    )
    const [group] = firstComponent(page)['groups'] as { source: { query: unknown } }[]
    expect(group!.source.query).toEqual({ filter: 'owner:u-42' })
  })

  test('without a reader the source is not fetched at all, and no reference is sent', () => {
    const page = resolveReaderReferences(
      pageOf([sidebarWith({ filter: 'owner:$currentUser.id' })]),
      undefined
    )
    const [group] = firstComponent(page)['groups'] as Record<string, unknown>[]
    expect(group).toEqual({ label: 'My apps' })
    expect(JSON.stringify(page)).not.toContain('$currentUser')
  })

  test('a value the reader does not have drops the source, never matching empty text', () => {
    const page = resolveReaderReferences(
      pageOf([sidebarWith({ filter: 'email:$currentUser.email' })]),
      { userId: 'u-1', role: 'viewer' }
    )
    const [group] = firstComponent(page)['groups'] as Record<string, unknown>[]
    expect(group).toEqual({ label: 'My apps' })
  })
})
