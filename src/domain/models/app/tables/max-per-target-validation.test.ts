/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateMaxPerTargetDeclarations } from './max-per-target-validation'
import type { App } from '@/domain/models/app'

const appWith = (eventField: Record<string, unknown>): Pick<App, 'tables'> =>
  ({
    tables: [
      {
        id: 1,
        name: 'events',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'capacity', type: 'integer' },
        ],
      },
      {
        id: 2,
        name: 'registrations',
        fields: [
          { id: 1, name: 'attendee', type: 'single-line-text' },
          { id: 2, name: 'event', type: 'relationship', relatedTable: 'events', ...eventField },
        ],
      },
    ],
  }) as unknown as Pick<App, 'tables'>

describe('validateMaxPerTargetDeclarations', () => {
  test('accepts a field without a cap', () => {
    expect(validateMaxPerTargetDeclarations(appWith({}))).toBe(true)
  })

  test('accepts a fixed cap on a many-to-one relationship', () => {
    expect(validateMaxPerTargetDeclarations(appWith({ maxPerTarget: 3 }))).toBe(true)
  })

  test('accepts a cap read from a number field of the related table', () => {
    const app = appWith({ maxPerTarget: { field: 'capacity' }, relationType: 'many-to-many' })
    expect(validateMaxPerTargetDeclarations(app)).toBe(true)
  })

  test('refuses a cap naming a field the related table lacks', () => {
    const verdict = validateMaxPerTargetDeclarations(appWith({ maxPerTarget: { field: 'seats' } }))
    expect(verdict).toContain("'seats'")
    expect(verdict).toContain('registrations.event')
  })

  test('refuses a cap naming a field that holds no number', () => {
    const verdict = validateMaxPerTargetDeclarations(appWith({ maxPerTarget: { field: 'title' } }))
    expect(verdict).toContain("'title'")
    expect(verdict).toContain('single-line-text')
  })

  test.each(['one-to-one', 'one-to-many'])('refuses a cap on a %s relationship', (relationType) => {
    const verdict = validateMaxPerTargetDeclarations(appWith({ maxPerTarget: 2, relationType }))
    expect(verdict).toContain('maxPerTarget')
    expect(verdict).toContain(relationType)
  })

  test('leaves a related table the app does not declare to its own rule', () => {
    const app = appWith({ maxPerTarget: { field: 'capacity' }, relatedTable: 'missing' })
    expect(validateMaxPerTargetDeclarations(app)).toBe(true)
  })
})
