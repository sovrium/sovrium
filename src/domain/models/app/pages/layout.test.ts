/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageLayoutSchema } from './layout'

describe('PageLayoutSchema', () => {
  const decode = Schema.decodeUnknownSync(PageLayoutSchema)

  test('decodes an empty layout (all optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  describe('sidebar', () => {
    test('decodes a sidebar with a single data-bound section', () => {
      const result = decode({
        sidebar: [
          {
            dataSource: {
              table: 'projects',
              filter: [{ field: 'id', operator: 'in', value: '$currentUser.assignments.projects' }],
              sort: [{ field: 'name', direction: 'asc' }],
            },
            template: {
              label: '$record.name',
              href: '/portal/projects/$record.id',
              archivedField: 'archived',
            },
          },
        ],
      })
      expect(result.sidebar).toHaveLength(1)
      expect(result.sidebar?.[0]?.dataSource.table).toBe('projects')
      expect(result.sidebar?.[0]?.template.archivedField).toBe('archived')
    })

    test('accepts $currentUser.activeAssignment as activeIndicator', () => {
      const result = decode({
        sidebar: [
          {
            dataSource: { table: 'projects' },
            template: { label: '$record.name', href: '/portal/$record.id' },
            activeIndicator: '$currentUser.activeAssignment',
          },
        ],
      })
      expect(result.sidebar?.[0]?.activeIndicator).toBe('$currentUser.activeAssignment')
    })

    test('rejects unknown activeIndicator literal', () => {
      expect(() =>
        decode({
          sidebar: [
            {
              dataSource: { table: 'projects' },
              template: { label: '$record.name', href: '/portal/$record.id' },
              activeIndicator: '$currentUser.somethingElse',
            },
          ],
        })
      ).toThrow()
    })
  })
})
