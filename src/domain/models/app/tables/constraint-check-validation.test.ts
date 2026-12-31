/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateConstraintChecks } from './constraint-check-validation'

const invoices = (condition: string) => ({
  tables: [
    {
      name: 'invoices',
      fields: [{ name: 'number' }, { name: 'amount' }, { name: 'paid' }, { name: 'status' }],
      constraints: [{ name: 'chk', check: condition }],
    },
  ],
})

const check = 'The check of the constraint "chk" of table "invoices"'

describe('validateConstraintChecks', () => {
  test.each([
    'amount > 0 AND (paid = false OR number IS NOT NULL)',
    "status IN ('open', 'closed;archived')",
    'deleted_at IS NULL',
  ])('accept %p', (condition) => {
    expect(validateConstraintChecks(invoices(condition))).toBe(true)
  })

  test('refuse a call outside the formula functions', () => {
    const text = "query_to_xml('SELECT 1', true, false, '') IS NOT NULL"
    expect(validateConstraintChecks(invoices(text))).toBe(
      `${check} calls query_to_xml, which is not a formula function: write the check with the formula's operators and functions instead.`
    )
    expect(validateConstraintChecks(invoices("md5(number) <> ''"))).toContain('calls md5')
  })

  test('refuse SELECT and a name that is not a field', () => {
    expect(validateConstraintChecks(invoices('amount > (SELECT 0)'))).toBe(
      `${check} uses SELECT, which a check cannot use: write the check with the formula's operators and functions instead.`
    )
    expect(validateConstraintChecks(invoices('price > 0'))).toBe(
      `${check} names price, which is not a field of the table "invoices": write the check over the table's fields instead.`
    )
  })
})

/** A site's pages whose tenant and slug are unique among the records meeting `where`. */
const pages = (where: string) => ({
  tables: [
    {
      name: 'pages',
      fields: [{ name: 'tenant' }, { name: 'slug' }, { name: 'status' }],
      unique: [{ fields: ['tenant', 'slug'], where }],
    },
  ],
})

describe('validateConstraintChecks on a unique rule', () => {
  test('accepts a condition over the fields', () => {
    expect(validateConstraintChecks(pages("status = 'published'"))).toBe(true)
  })

  test('refuses a condition calling another function, naming the rule and the function', () => {
    expect(validateConstraintChecks(pages("md5(status) = 'x'"))).toBe(
      'The where condition of the unique rule over tenant, slug of table "pages" calls md5, which is not a formula function: write the condition with the formula\'s operators and functions instead.'
    )
  })

  test('refuses a condition naming a column the table does not have', () => {
    expect(validateConstraintChecks(pages("state = 'x'"))).toContain('names state')
  })
})
