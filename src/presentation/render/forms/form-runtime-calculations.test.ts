/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateCalculation,
  parseCalculationFormula,
  type CalculationExpression,
} from '@/domain/models/app/forms/form-calculation-service'
import { FORM_RUNTIME_CALCULATION_EVALUATOR_SCRIPT } from './form-runtime-calculations'

type BrowserEvaluate = (
  expr: CalculationExpression,
  values: Readonly<Record<string, unknown>>
) => number | undefined

// The shipped string, instantiated as the browser runs it.
const browserEvaluate = new Function(
  `return (function () {${FORM_RUNTIME_CALCULATION_EVALUATOR_SCRIPT}; return evaluateCalc })()`
)() as BrowserEvaluate

const CASES: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> = [
  ['{{round (multiply covers price) 2}}', { covers: '24', price: '18.50' }],
  ['{{round (multiply subtotal 1.1) 2}}', { subtotal: 444 }],
  ['{{divide a b}}', { a: 3, b: 0 }],
  ['{{modulo a 4}}', { a: 10 }],
  ['{{percentage a b 1}}', { a: 1, b: 3 }],
  ['{{clamp a 0 10}}', { a: 42 }],
  ['{{min a b}}', { a: 2, b: -1 }],
  ['{{max a b}}', { a: 2, b: -1 }],
  ['{{abs (subtract a b)}}', { a: 2, b: 7 }],
  ['{{ceil a}}', { a: 1.2 }],
  ['{{floor a}}', { a: 1.8 }],
  ['{{round a}}', { a: 2.5 }],
  ['{{multiply a b}}', { a: '3', b: '' }],
  ['{{multiply a missing}}', { a: 3 }],
  ['{{add a 1}}', { a: 'not a number' }],
]

describe('form runtime calculation evaluator', () => {
  test.each(CASES)('%p computes what the server computes', (formula, values) => {
    const parsed = parseCalculationFormula(formula)
    if ('error' in parsed) throw new Error(parsed.error)
    expect(browserEvaluate(parsed, values)).toEqual(evaluateCalculation(parsed, values))
  })
})
