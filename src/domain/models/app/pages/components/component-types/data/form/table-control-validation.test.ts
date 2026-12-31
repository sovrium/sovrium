/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTableFormControls } from './table-control-validation'

const appWith = (field: string, control: string) => ({
  tables: [
    {
      name: 'release_settings',
      fields: [
        { name: 'admin_password', type: 'single-line-text' },
        { name: 'replicas', type: 'integer' },
      ],
    },
  ],
  pages: [
    {
      name: 'settings',
      components: [
        {
          type: 'form',
          dataSource: { table: 'release_settings', mode: 'single' },
          fields: [{ field, control }],
        },
      ],
    },
  ],
})

describe('validateTableFormControls', () => {
  test('refuses a password over an integer column, naming the field and its type', () => {
    const [message] = validateTableFormControls(appWith('replicas', 'password'))
    expect(message).toContain('replicas')
    expect(message).toContain('integer')
  })

  test('accepts a password or a textarea over a text column', () => {
    expect(validateTableFormControls(appWith('admin_password', 'password'))).toEqual([])
    expect(validateTableFormControls(appWith('admin_password', 'textarea'))).toEqual([])
  })

  test('leaves the other controls to their own rules', () => {
    expect(validateTableFormControls(appWith('replicas', 'number'))).toEqual([])
  })
})
