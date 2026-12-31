/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateLabelTargets } from './label-for-validation'

const pageOf = (name: string, components: readonly unknown[]) => ({
  name,
  path: `/${name}`,
  components,
})

describe('validateLabelTargets', () => {
  test('a label naming a control of its own page passes, at any depth', () => {
    expect(
      validateLabelTargets({
        pages: [
          pageOf('signup', [
            { type: 'label', text: 'Email', for: 'email' },
            { type: 'card', children: [{ type: 'input', props: { id: 'email' } }] },
          ]),
        ],
      })
    ).toEqual([])
  })

  test('a label naming an id of another page is refused, naming the text and the id', () => {
    const [message] = validateLabelTargets({
      pages: [
        pageOf('signup', [{ type: 'label', text: 'Billing email', for: 'billing-email' }]),
        pageOf('billing', [{ type: 'input', props: { id: 'billing-email' } }]),
      ],
    })
    expect(message).toContain('Billing email')
    expect(message).toContain('billing-email')
    expect(message).toContain('signup')
  })

  test('a label with no for is not checked', () => {
    expect(validateLabelTargets({ pages: [pageOf('p', [{ type: 'label', text: 'Hi' }])] })).toEqual(
      []
    )
  })

  test('a config without pages has nothing to refuse', () => {
    expect(validateLabelTargets({})).toEqual([])
    expect(validateLabelTargets(undefined)).toEqual([])
  })
})
