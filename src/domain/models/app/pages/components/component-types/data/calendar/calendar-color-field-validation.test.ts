/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateCalendarColorFields } from './calendar-color-field-validation'

const app = (colorField: string) => ({
  tables: [
    {
      name: 'pieces',
      fields: [
        { name: 'channel', type: 'single-select' },
        { name: 'channels', type: 'multi-select' },
      ],
    },
  ],
  pages: [
    {
      name: 'event-calendar',
      components: [
        {
          type: 'container',
          children: [{ type: 'event-calendar', dataSource: { table: 'pieces' }, colorField }],
        },
      ],
    },
  ],
})

describe('validateCalendarColorFields', () => {
  test('refuses a multi-select, naming colorField and the field', () => {
    const [message] = validateCalendarColorFields(app('channels'))
    expect(message).toContain('colorField')
    expect(message).toContain("'channels'")
  })

  test('accepts a single-select', () => {
    expect(validateCalendarColorFields(app('channel'))).toEqual([])
  })

  test('leaves an unknown field to the field-reference sweep', () => {
    expect(validateCalendarColorFields(app('chanel'))).toEqual([])
  })
})
