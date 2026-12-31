/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildResponsiveColumnClasses } from './responsive-resolver'

describe('buildResponsiveColumnClasses', () => {
  test('prefixes the columns each breakpoint override sets', () => {
    expect(
      buildResponsiveColumnClasses({
        mobile: { props: { columns: 1 } },
        sm: { props: { columns: 2 } },
        lg: { props: { columns: 4 } },
      })
    ).toBe('sm:grid-cols-2 lg:grid-cols-4')
  })

  test('maps the named column scale', () => {
    expect(buildResponsiveColumnClasses({ md: { props: { columns: 'lg' } } })).toBe(
      'md:grid-cols-3'
    )
  })

  test('returns undefined when no breakpoint sets columns', () => {
    expect(buildResponsiveColumnClasses(undefined)).toBeUndefined()
    expect(buildResponsiveColumnClasses({ mobile: { props: { columns: 2 } } })).toBeUndefined()
    expect(buildResponsiveColumnClasses({ md: { props: { className: 'p-4' } } })).toBeUndefined()
  })
})
