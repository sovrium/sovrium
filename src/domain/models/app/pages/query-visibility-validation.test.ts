/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

/** A page declaring one two-valued property, gated by whatever a case passes. */
const brandPage = (
  gate: unknown,
  query: unknown = { mark: { default: 'config', enum: ['config', 'example'] } }
) => ({
  name: 'brand',
  path: '/brand',
  query,
  components: [
    {
      type: 'container',
      element: 'section',
      visibility: { query: gate },
      children: [{ type: 'text', content: 'Worked example' }],
    },
  ],
})

describe('queryVisibilityViolations', () => {
  test('accepts a gate on a declared property, against a declared value', () => {
    expect(collectPageBindingViolations(brandPage({ name: 'mark', eq: 'example' }))).toEqual([])
  })

  test('accepts set membership over declared values', () => {
    expect(
      collectPageBindingViolations(brandPage({ name: 'mark', in: ['config', 'example'] }))
    ).toEqual([])
  })

  test('refuses a property `page.query` does not declare', () => {
    const [violation] = collectPageBindingViolations(brandPage({ name: 'marc', eq: 'example' }))
    expect(violation).toContain('"marc"')
    expect(violation).toContain('does not declare')
  })

  test('refuses a value the property enum does not carry — the gate is dead', () => {
    // The failure this rule exists for. `page.query` clamps an unknown URL value
    // to `default`, so `eq: 'exampl'` can never hold and the block renders under
    // NO url — while the page still looks complete, because the other branch
    // renders. The positive control is the accepting case above: the same page
    // with the spelling corrected is silent.
    const [violation] = collectPageBindingViolations(brandPage({ name: 'mark', eq: 'exampl' }))
    expect(violation).toContain('exampl')
    expect(violation).toContain('can never hold')
  })

  test('refuses an out-of-enum member inside `in`, naming only that member', () => {
    const [violation] = collectPageBindingViolations(
      brandPage({ name: 'mark', in: ['config', 'exampl'] })
    )
    expect(violation).toContain('[exampl]')
    expect(violation).not.toContain('[config, exampl]')
  })

  test('refuses the four numeric operators over a declared list of strings', () => {
    const [violation] = collectPageBindingViolations(brandPage({ name: 'mark', gt: 'config' }))
    expect(violation).toContain('numeric operator(s) [gt]')
  })

  test('exempts `contains` from membership — a substring is legitimately not a member', () => {
    expect(collectPageBindingViolations(brandPage({ name: 'mark', contains: 'exam' }))).toEqual([])
  })

  test('accepts the presence flags — an absent or empty query value is empty', () => {
    expect(collectPageBindingViolations(brandPage({ name: 'mark', isEmpty: true }))).toEqual([])
    expect(collectPageBindingViolations(brandPage({ name: 'mark', isNotEmpty: true }))).toEqual([])
  })

  test('reads the gate from the legacy `props.visibility` position too', () => {
    // `extractVisibility` reads both positions at render time, so a rule reading
    // only the schema one would decline to refuse exactly the pages written in
    // the other spelling.
    const [violation] = collectPageBindingViolations({
      name: 'brand',
      path: '/brand',
      query: { mark: { default: 'config', enum: ['config', 'example'] } },
      components: [
        {
          type: 'container',
          element: 'section',
          props: { visibility: { query: { name: 'mark', eq: 'exampl' } } },
          children: [{ type: 'text', content: 'Worked example' }],
        },
      ],
    })
    expect(violation).toContain('exampl')
  })

  test('refuses a gate on a page declaring no query properties at all', () => {
    const { query: _none, ...withoutQuery } = brandPage({ name: 'mark', eq: 'example' })
    const [violation] = collectPageBindingViolations(withoutQuery)
    expect(violation).toContain('does not declare')
  })

  test('reaches a gate NESTED inside another component', () => {
    // The gate excludes recursively, unlike `condition`, so the rule has to see
    // a nested one — otherwise the exact shape this key exists for (a body
    // inside the panel that frames it) is the shape nothing validates.
    const [violation] = collectPageBindingViolations({
      name: 'brand',
      path: '/brand',
      query: { mark: { default: 'config', enum: ['config', 'example'] } },
      components: [
        {
          type: 'container',
          element: 'section',
          children: [
            {
              type: 'container',
              element: 'div',
              visibility: { query: { name: 'mark', eq: 'exampl' } },
              children: [{ type: 'text', content: 'Worked example' }],
            },
          ],
        },
      ],
    })
    expect(violation).toContain('exampl')
  })
})
