/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAttributeReferences } from './attribute-reference-validation'
import type { AuthAttribute } from '@/domain/models/app/auth/attributes'

const declared: readonly AuthAttribute[] = [
  { name: 'region', type: 'single-select', options: ['north', 'south'] },
]

describe('validateAttributeReferences', () => {
  test('refuses a rule or a filter naming an undeclared attribute', () => {
    const rule = (value: string) => ({
      auth: { attributes: declared },
      tables: [
        {
          name: 't',
          rowLevelPermissions: { read: { when: { field: 'r', operator: 'eq', value } } },
        },
      ],
    })
    expect(validateAttributeReferences(rule('$currentUser.attributes.region'))).toBeUndefined()
    expect(validateAttributeReferences(rule('$currentUser.attributes.territory'))).toContain(
      'territory'
    )
    expect(
      validateAttributeReferences({
        auth: { attributes: declared },
        pages: [
          {
            components: [
              {
                dataSource: {
                  filter: [
                    { field: 'r', operator: 'eq', value: '$currentUser.attributes.territory' },
                  ],
                },
              },
            ],
          },
        ],
      })
    ).toContain('does not declare')
  })
})

const viewing = (name: string) => ({
  auth: {
    attributes: [{ name: 'region', type: 'text' }] as unknown as readonly AuthAttribute[],
  },
  tables: [
    {
      name: 'notices',
      views: [
        {
          id: 'my-region',
          filters: {
            and: [
              { field: 'region', operator: 'equals', value: `$currentUser.attributes.${name}` },
            ],
          },
        },
      ],
    },
  ],
})

describe('a view filter on an account value', () => {
  test('is refused when the attribute is undeclared, naming the view, and accepted when declared', () => {
    expect(validateAttributeReferences(viewing('territory'))).toContain('view "my-region"')
    expect(validateAttributeReferences(viewing('territory'))).toContain('territory')
    expect(validateAttributeReferences(viewing('region'))).toBeUndefined()
  })
})
