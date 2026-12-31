/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeInputGroupActionClasses,
  computeInputGroupAddonClasses,
  computeInputGroupClasses,
  computeInputGroupFieldClasses,
} from './input-group-default-classes'

describe('input-group-default-classes', () => {
  /** shadcn's anatomy: the group is the one box, the field inside it is not. */
  test('the border and the radius are the group’s, never the field’s', () => {
    expect(computeInputGroupClasses()).toContain('rounded-lg border border-input')
    const field = computeInputGroupFieldClasses()
    expect(field).toContain('rounded-none')
    expect(field).toContain('border-0')
  })

  /** The ring follows the field, but is drawn on the group around the pair. */
  test('the focus ring is drawn on the group when its field takes focus', () => {
    expect(computeInputGroupClasses()).toContain(
      'has-[[data-slot=input-group-control]:focus-visible]:ring-3'
    )
    expect(computeInputGroupFieldClasses()).toContain('focus-visible:ring-0')
  })

  /** A disabled button inside the group (an empty Send) leaves the field it sits beside readable. */
  test('the group dims when its field is disabled, not when a button inside it is', () => {
    const group = computeInputGroupClasses()
    expect(group).toContain('has-[[data-slot=input-group-control]:disabled]:opacity-50')
    expect(group).not.toMatch(/(^| )has-disabled:/)
  })

  test('an addon is ordered by its alignment, and a lone mark reads at icon size', () => {
    expect(computeInputGroupAddonClasses({ align: 'inline-start' })).toContain('order-first')
    expect(computeInputGroupAddonClasses({ align: 'inline-end' })).toContain('order-last')
    expect(computeInputGroupAddonClasses({ align: 'inline-start', content: '⌕' })).toContain(
      'text-lg'
    )
    const word = computeInputGroupAddonClasses({ align: 'inline-start', content: 'kg' })
    expect(word).toContain('text-sm')
    expect(word).not.toContain('text-lg')
    expect(computeInputGroupAddonClasses({ align: 'inline-start', content: '⌕' })).not.toContain(
      'text-sm'
    )
  })

  test('the action is a small ghost button', () => {
    const action = computeInputGroupActionClasses()
    expect(action).toContain('h-6')
    expect(action).toContain('hover:bg-muted')
  })
})
