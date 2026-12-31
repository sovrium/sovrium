/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllSystemSourceReferences } from './system-source-validation'

describe('validateAllSystemSourceReferences', () => {
  test('returns true when there are no pages', () => {
    // GIVEN: an app with a catalog but no pages to reference it
    const app = { systemSources: [{ name: 'runs' }] }

    // WHEN/THEN: nothing to validate → true
    expect(validateAllSystemSourceReferences(app)).toBe(true)
  })

  test('returns true when no component uses the { systemSource } shorthand', () => {
    // GIVEN: a page whose components bind to DB tables only
    const app = {
      systemSources: [{ name: 'runs' }],
      pages: [{ components: [{ type: 'table', dataSource: { table: 'orders' } }] }],
    }

    // WHEN/THEN: no refs to resolve → true
    expect(validateAllSystemSourceReferences(app)).toBe(true)
  })

  test('returns true when a top-level reference resolves to a declared source', () => {
    // GIVEN: a data-table bound via { systemSource: 'runs' } and 'runs' declared
    const app = {
      systemSources: [{ name: 'runs' }],
      pages: [{ components: [{ type: 'table', dataSource: { systemSource: 'runs' } }] }],
    }

    // WHEN/THEN: the reference resolves → true
    expect(validateAllSystemSourceReferences(app)).toBe(true)
  })

  test('returns an error naming the unknown reference (the offline-validate win)', () => {
    // GIVEN: a reference to 'nope' that is NOT declared in the catalog
    const app = {
      systemSources: [{ name: 'runs' }],
      pages: [{ components: [{ type: 'table', dataSource: { systemSource: 'nope' } }] }],
    }

    // WHEN: validated
    const result = validateAllSystemSourceReferences(app)

    // THEN: an error string names the offending reference + the available source
    expect(result).not.toBe(true)
    expect(result).toContain("system source 'nope'")
    expect(result).toContain('runs')
  })

  test('reports the missing catalog when systemSources is absent entirely', () => {
    // GIVEN: a reference but no app.systemSources catalog at all
    const app = {
      pages: [{ components: [{ type: 'table', dataSource: { systemSource: 'runs' } }] }],
    }

    // WHEN: validated
    const result = validateAllSystemSourceReferences(app)

    // THEN: the error explains there is no declared catalog
    expect(result).not.toBe(true)
    expect(result).toContain('No sources are declared in app.systemSources[]')
  })

  test('resolves references nested inside a container component’s children', () => {
    // GIVEN: a system-source data-table nested one level deep inside a container
    const app = {
      systemSources: [{ name: 'runs' }],
      pages: [
        {
          components: [
            {
              type: 'container',
              children: [{ type: 'table', dataSource: { systemSource: 'runs' } }],
            },
          ],
        },
      ],
    }

    // WHEN/THEN: the recursive walk finds + resolves the nested reference → true
    expect(validateAllSystemSourceReferences(app)).toBe(true)
  })

  test('catches an unknown reference nested inside a container’s children', () => {
    // GIVEN: a nested data-table referencing an undeclared 'ghost' source
    const app = {
      systemSources: [{ name: 'runs' }],
      pages: [
        {
          components: [
            {
              type: 'container',
              children: [{ type: 'table', dataSource: { systemSource: 'ghost' } }],
            },
          ],
        },
      ],
    }

    // WHEN: validated
    const result = validateAllSystemSourceReferences(app)

    // THEN: the nested unknown reference is reported
    expect(result).not.toBe(true)
    expect(result).toContain("system source 'ghost'")
  })
})
