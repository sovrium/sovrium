/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The top-level automation-action union, as a DECODER.
 *
 * Its sibling `action-union-parity.test.ts` asserts the other half of the
 * contract — that every arm of the `Schema.Union` has a matching arm in the
 * hand-written `Action` TS union. This file asserts what the union does at
 * runtime: it admits a declared `type`/`operator` pair, refuses an undeclared
 * one, and keeps the `identifier` annotation that decides which `$def` the
 * published JSON Schema writes it to.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from './action-union'

describe('ActionSchema', () => {
  test('should decode a declared type/operator pair', () => {
    // GIVEN: a delay action, one arm of the union
    const action = {
      name: 'pauseBeforeRetry',
      type: 'delay',
      operator: 'wait',
      props: { duration: '30s' },
    }

    // WHEN: it is decoded through the top-level union
    const decoded = Schema.decodeSync(ActionSchema)(action)

    // THEN: the arm is selected and the props survive
    expect(decoded.type).toBe('delay')
    expect((decoded as { readonly operator: string }).operator).toBe('wait')
  })

  test('should refuse an undeclared type', () => {
    // GIVEN: an action whose `type` matches no arm of the union
    const action = {
      name: 'teleport',
      type: 'teleport',
      operator: 'now',
      props: {},
    }

    // WHEN / THEN: no arm accepts it
    expect(() => Schema.decodeSync(ActionSchema)(action)).toThrow()
  })

  test('should refuse a declared type with an undeclared operator', () => {
    // GIVEN: a real action type carrying an operator it does not define
    const action = {
      name: 'pauseBeforeRetry',
      type: 'delay',
      operator: 'hibernate',
      props: { duration: '30s' },
    }

    // WHEN / THEN: the arm is keyed by the PAIR, so this is refused too
    expect(() => Schema.decodeSync(ActionSchema)(action)).toThrow()
  })

  test('should keep the `AutomationAction` identifier distinct from the component action', () => {
    // GIVEN: the union's annotations — Effect keys JSON Schema `$defs` by
    // `identifier`, so a collision with the component-action union erases one
    // of the two from the published schema.
    // WHEN: the identifier is read back
    const identifier = ActionSchema.ast.annotations?.['identifier']

    // THEN: it is the automation-side name
    expect(identifier).toBe('AutomationAction')
  })
})
