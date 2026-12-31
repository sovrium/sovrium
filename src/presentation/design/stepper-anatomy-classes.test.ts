/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeStepperButtonClasses,
  computeStepperItemClasses,
  computeStepperSeparatorClasses,
  stepperButtonAttributes,
  STEPPER_INDICATOR_CLASSES,
} from './stepper-anatomy-classes'

describe('stepper on the shadcn anatomy', () => {
  test('the step is the named group its parts read their state from', () => {
    expect(computeStepperItemClasses(false).split(' ')).toContain('group/step')
    expect(computeStepperItemClasses(true).split(' ')).toContain('group/step')
  })

  test('a done step and the current step are both filled in the primary colour, with no ring', () => {
    expect(STEPPER_INDICATOR_CLASSES).toContain('group-data-[state=done]/step:bg-primary')
    expect(STEPPER_INDICATOR_CLASSES).toContain('group-data-[state=current]/step:bg-primary')
    expect(STEPPER_INDICATOR_CLASSES).not.toContain('ring')
  })

  test('the separator turns primary once its step is done', () => {
    expect(computeStepperSeparatorClasses(false)).toContain('bg-border')
    expect(computeStepperSeparatorClasses(false)).toContain(
      'group-data-[state=done]/step:bg-primary'
    )
  })

  test('the buttons read shadcn roles only, never a --sv-* variable', () => {
    for (const variant of ['default', 'outline'] as const) {
      expect(computeStepperButtonClasses(variant)).not.toContain('--sv-')
      expect(stepperButtonAttributes(variant)).toMatchObject({
        'data-slot': 'button',
        'data-variant': variant,
      })
    }
    expect(computeStepperButtonClasses('default')).toContain('bg-primary')
  })
})
