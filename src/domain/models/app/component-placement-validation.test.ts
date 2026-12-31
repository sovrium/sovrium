/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateComponentPlacements } from './component-placement-validation'

describe('validateComponentPlacements', () => {
  test('should accept an app without pages', () => {
    expect(validateComponentPlacements({ name: 'app' } as never)).toBe(true)
  })

  test('should report a page form section naming a field the form does not draw', () => {
    const app = {
      name: 'app',
      tables: [
        {
          id: 1,
          name: 'clients',
          fields: [{ id: 1, name: 'company_name', type: 'single-line-text' }],
        },
      ],
      pages: [
        {
          name: 'edit',
          path: '/edit',
          components: [
            {
              type: 'form',
              dataSource: { table: 'clients', mode: 'single' },
              sections: [{ title: 'Billing', fields: ['vat_number'] }],
            },
          ],
        },
      ],
    }
    expect(validateComponentPlacements(app as never)).toContain("'vat_number'")
  })
})
