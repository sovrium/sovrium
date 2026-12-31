/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

/** The shape every case below varies: one constrained segment, nothing else. */
const kitPage = (params: unknown, path = '/kit/:type') => ({
  name: 'kit',
  path,
  params,
  components: [{ type: 'text', content: 'Kit' }],
})

/** A well-formed constraint: the catalogue endpoint, keyed by `type`. */
const catalogueSource = (extra: Record<string, unknown> = {}) => ({
  type: {
    system: { endpoint: '/api/admin/schema/component-types', ...extra },
    valueKey: 'type',
  },
})

describe('routeParamAllowListViolations', () => {
  test('accepts a constraint naming a segment the path declares', () => {
    expect(collectPageBindingViolations(kitPage(catalogueSource()))).toEqual([])
  })

  test('accepts a page declaring no params at all — the key is opt-in', () => {
    // The POSITIVE CONTROL for every refusal below: the same page shape with no
    // `params` key is silent, so a refusal turns on the declaration rather than
    // on the page happening to have a `:segment`.
    const { params: _dropped, ...withoutParams } = kitPage(catalogueSource())
    expect(collectPageBindingViolations(withoutParams)).toEqual([])
  })

  test('refuses a constraint on a parameter the path does not declare', () => {
    // The inert case, and the reason the key is validated outside the schema:
    // a constraint nothing reads leaves every segment served, which looks
    // exactly like the constraint working.
    const [violation] = collectPageBindingViolations(
      kitPage({ category: { system: { endpoint: '/api/admin/schema/component-types' } } })
    )
    expect(violation).toContain('"category"')
    expect(violation).toContain('its own path does not declare')
  })

  test('refuses a name no path segment could ever spell', () => {
    const [violation] = collectPageBindingViolations(
      kitPage({ 'ui-kit type': { system: { endpoint: '/api/admin/schema/component-types' } } })
    )
    expect(violation).toContain('not a legal parameter name')
  })

  test('refuses `system.param` — the set would be chosen by an unvouched segment', () => {
    const [violation] = collectPageBindingViolations(
      kitPage(catalogueSource({ param: 'type' }), '/kit/:type')
    )
    expect(violation).toContain('params.type.system.param')
    expect(violation).toContain('ordering dependency')
  })

  test('refuses `system.bindTo` — there is no page yet to carry a control', () => {
    const [violation] = collectPageBindingViolations(catalogueBindTo())
    expect(violation).toContain('params.type.system.bindTo')
  })

  test('refuses `system.sharedFilter` on the same grounds as bindTo', () => {
    const [violation] = collectPageBindingViolations(
      kitPage(catalogueSource({ sharedFilter: { params: ['status'] } }))
    )
    expect(violation).toContain('params.type.system.sharedFilter')
  })

  test('names every refused envelope key rather than stopping at the first', () => {
    // One boot, one fix. Reporting only the first would make an author who
    // declared two impossible keys pay two boot cycles to learn both.
    const violations = collectPageBindingViolations(
      kitPage(catalogueSource({ param: 'type', bindTo: 'status-filter' }))
    )
    expect(violations.filter((line) => line.includes('params.type.system.'))).toHaveLength(2)
  })
})

const catalogueBindTo = () => kitPage(catalogueSource({ bindTo: 'status-filter' }))
