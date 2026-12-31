/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  domainCheckSentence,
  validatePostgresDomainChecks,
} from './postgres-domain-check-validation'

const check = (text: string) => domainCheckSentence('positive_amount', text)
const subject = 'postgres.types: the check of the domain "positive_amount"'

describe('domainCheckSentence', () => {
  test.each(['VALUE > 0', 'value BETWEEN 1 AND 100', 'ROUND(VALUE, 2) = VALUE'])(
    'accepts %p',
    (text) => {
      expect(check(text)).toBeUndefined()
    }
  )

  test('refuses a character outside the language, first', () => {
    expect(check('VALUE > 0) ; CREATE TABLE stray_marker (x int); SELECT (1')).toBe(
      `${subject} holds the character ';' at position 12, which a check cannot use outside text between single quotes.`
    )
  })

  test('refuses SELECT', () => {
    expect(check('VALUE > (SELECT 0)')).toBe(
      `${subject} uses SELECT, which a check cannot use: a domain's check compares VALUE with the formula's operators and functions.`
    )
  })

  test('refuses a call to a function outside the vocabulary', () => {
    expect(check("md5(VALUE::text) <> ''")).toBe(
      `${subject} calls md5, which is not a formula function.`
    )
  })

  test('refuses a name other than VALUE', () => {
    expect(check('amount > 0')).toBe(
      `${subject} names amount, which is not VALUE: a domain's check reads only VALUE.`
    )
  })
})

describe('validatePostgresDomainChecks', () => {
  test('reads only domains with a check', () => {
    expect(
      validatePostgresDomainChecks({
        postgres: {
          types: [
            { name: 'level', kind: 'enum', values: ['low'] },
            { name: 'positive_amount', kind: 'domain', base: 'numeric(12,2)', check: 'VALUE > 0' },
          ],
        },
      })
    ).toBe(true)
  })
})
