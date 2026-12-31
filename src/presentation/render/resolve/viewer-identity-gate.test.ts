/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyViewerIdentityConditions } from './viewer-identity-gate'
import type { Page } from '@/domain/models/app/pages'

const own = 'ada@example.com'
const tree = [
  {
    type: 'container',
    children: [
      {
        type: 'container',
        props: { 'data-testid': 'danger' },
        visibility: { condition: { field: '$user.email', operator: 'neq', value: own } },
      },
      {
        type: 'text',
        props: {
          'data-testid': 'self-note',
          visibility: { condition: { field: '$user.email', operator: 'eq', value: own } },
        },
      },
      {
        type: 'text',
        props: { 'data-testid': 'role-gated' },
        visibility: { condition: { field: '$user.role', operator: 'eq', value: 'admin' } },
      },
    ],
  },
] as unknown as Page['components']

const childrenOf = (components: Page['components']) =>
  ((components ?? [])[0] as unknown as { children: readonly Record<string, unknown>[] }).children

describe('applyViewerIdentityConditions', () => {
  test('removes what the identity fails and answers what it passes, at depth', () => {
    const gated = childrenOf(applyViewerIdentityConditions(tree, { id: 'u1', email: own }))
    expect(gated.map((node) => (node['props'] as Record<string, unknown>)['data-testid'])).toEqual([
      'self-note',
      'role-gated',
    ])
    // The answered condition is taken off, so the session gate does not judge it again.
    expect((gated[0]?.['props'] as Record<string, unknown>)['visibility']).toEqual({})
    // A condition the identity does not answer is left for the session gate.
    expect(gated[1]?.['visibility']).toEqual({
      condition: { field: '$user.role', operator: 'eq', value: 'admin' },
    })
  })

  test('on a colleague, keeps the gestures and removes the note', () => {
    const gated = childrenOf(
      applyViewerIdentityConditions(tree, { id: 'u2', email: 'bo@example.com' })
    )
    expect(gated.map((node) => (node['props'] as Record<string, unknown>)['data-testid'])).toEqual([
      'danger',
      'role-gated',
    ])
    expect(gated[0]?.['visibility']).toEqual({})
  })

  test('a part for somebody signed in is drawn for a person, and not for her key', () => {
    const parts = [
      {
        type: 'container',
        children: [
          {
            type: 'text',
            props: { 'data-testid': 'acts' },
            visibility: { when: 'authenticated', capability: 'administer-accounts' },
          },
          {
            type: 'text',
            props: { 'data-testid': 'people', visibility: { when: 'authenticated' } },
          },
          {
            type: 'text',
            props: { 'data-testid': 'visitors' },
            visibility: { when: 'unauthenticated' },
          },
        ],
      },
    ] as unknown as Page['components']

    // Answered and taken off; what stands beside it is left for the gates that run next.
    const hers = childrenOf(applyViewerIdentityConditions(parts, { id: 'u1' }))
    expect(hers).toHaveLength(3)
    expect(hers[0]?.['visibility']).toEqual({ capability: 'administer-accounts' })
    expect((hers[1]?.['props'] as Record<string, unknown>)['visibility']).toEqual({})
    expect(hers[2]?.['visibility']).toEqual({ when: 'unauthenticated' })

    const keys = childrenOf(applyViewerIdentityConditions(parts, { id: 'u1', byKey: true }))
    expect(keys.map(({ visibility }) => visibility)).toEqual([{ when: 'unauthenticated' }])
  })

  test('without an identity, the tree is returned as it is', () => {
    expect(applyViewerIdentityConditions(tree, undefined)).toBe(tree)
  })
})
