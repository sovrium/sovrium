/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bridge renders an island control OUTSIDE the island runtime, so the
 * failure mode it has is not "one specimen looks wrong" — it is a THROW during
 * `renderToString`, which is unrecoverable and takes the whole page with it: a
 * control whose `useQuery` finds no provider would answer the UI kit page with
 * a 500 for every type because of one.
 *
 * So the assertion that matters is total over the field types the catalog can
 * hand it: every one renders, and none of them throws. A per-type E2E cannot
 * reach that — the page is down as soon as any single type fails, so the suite
 * reports one failure whatever the cause, and says nothing about which control
 * did it.
 */

import { describe, expect, test } from 'bun:test'
import { fieldSpecimen } from '@/domain/models/app/design/field-specimen'
import { KNOWN_FIELD_TYPES } from '@/domain/models/app/tables/fields/field-types/advanced/unknown-field'
import { renderFieldSpecimen } from './field-specimen-renderer'

describe('renderFieldSpecimen', () => {
  /**
   * Not-throwing IS the assertion, and deliberately not "emits markup": a
   * `button` field draws nothing at all without a `button` config, which a bare
   * descriptor never carries, so an emptiness claim would need a hard-coded
   * exception that rots the next time a control gains a conditional.
   */
  test.each([...KNOWN_FIELD_TYPES])('renders the %s control without throwing', (fieldType) => {
    expect(() =>
      renderFieldSpecimen(
        fieldSpecimen({ name: fieldType, fieldType, surface: 'crud-form-island' })
      )
    ).not.toThrow()
  })

  /**
   * A `relationship` field draws the searching picker — `role="combobox"`, not
   * the plain text box the SSR skeleton would have drawn — which is the whole
   * reason this bridge imports the island's `renderField` instead of the
   * cheaper `renderSkeletonField`.
   */
  test('draws the relationship control as the searching picker it ships as', () => {
    const rendered = renderFieldSpecimen(
      fieldSpecimen({ name: 'company', fieldType: 'relationship', surface: 'crud-form-island' })
    )

    expect(rendered.html).toContain('role="combobox"')
    expect(rendered.anchor).toBe('company')
    expect(rendered.fidelity).toBe('exact')
  })
})
