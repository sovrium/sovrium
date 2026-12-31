/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  businessRuleNotices,
  validateBusinessRuleAppReferences,
  validateBusinessRuleChains,
  validateBusinessRules,
} from './business-rule-validation'
import type { BusinessRule } from './rules'

const FIELDS = [
  { name: 'number', type: 'single-line-text' },
  { name: 'amount', type: 'decimal' },
  {
    name: 'status',
    type: 'single-select',
    options: ['draft', 'validated', { value: 'paid', label: 'Paid' }, 'cancelled'],
    default: 'draft',
  },
  { name: 'line_count', type: 'count' },
  { name: 'created', type: 'created-at' },
  {
    name: 'customer',
    type: 'relationship',
    relatedTable: 'customers',
    relationType: 'many-to-one',
  },
]

const invoices = (...rules: readonly BusinessRule[]) => ({
  name: 'invoices',
  fields: FIELDS,
  rules,
})

const LOCK: BusinessRule = {
  name: 'invoice-frozen',
  kind: 'lock',
  when: { field: 'status', operator: 'in', value: ['validated', 'paid'] },
  fields: ['number', 'amount'],
}

const FLOW: BusinessRule = {
  name: 'invoice-status-flow',
  kind: 'transition',
  field: 'status',
  initial: ['draft'],
  allow: [
    { from: 'draft', to: ['validated'] },
    { from: 'validated', to: ['paid', 'draft'] },
    { from: '*', to: ['cancelled'] },
  ],
}

const CHECK: BusinessRule = {
  name: 'validated-needs-lines',
  kind: 'validate',
  if: { field: 'status', operator: 'eq', value: 'validated' },
  require: { field: 'line_count', operator: 'neq', value: 0 },
  message: 'A validated invoice needs at least one line.',
}

describe('validateBusinessRules', () => {
  test('accepts a lock, a transition and a validation that the table can judge', () => {
    expect(validateBusinessRules(invoices(LOCK, FLOW, CHECK))).toBeUndefined()
  })

  test('accepts a table with no rules', () => {
    expect(validateBusinessRules({ name: 'invoices', fields: FIELDS })).toBeUndefined()
  })

  test('refuses two rules of one table sharing a name', () => {
    const error = validateBusinessRules(invoices(LOCK, { ...CHECK, name: 'invoice-frozen' }))
    expect(error?.message).toContain('Two rules of this table are named "invoice-frozen"')
    expect(error?.path).toEqual(['rules', '1', 'name'])
  })

  describe('lock', () => {
    test('refuses a lock declaring both fields and except', () => {
      const error = validateBusinessRules(invoices({ ...LOCK, except: ['status'] }))
      expect(error?.message).toContain('declares both fields and except')
      expect(error?.path).toEqual(['rules', '0', 'except'])
    })

    test('refuses a locked field the table does not declare', () => {
      const error = validateBusinessRules(invoices({ ...LOCK, fields: ['number', 'totl'] }))
      expect(error?.message).toContain('"totl" is not a field of this table')
      expect(error?.path).toEqual(['rules', '0', 'fields'])
    })

    test('refuses locking a computed field, a system-managed field or a system column', () => {
      expect(
        validateBusinessRules(invoices({ ...LOCK, fields: ['line_count'] }))?.message
      ).toContain('is a count field, computed rather than written')
      expect(validateBusinessRules(invoices({ ...LOCK, fields: ['created'] }))?.message).toContain(
        'is a created-at field, which no caller writes'
      )
      expect(
        validateBusinessRules(invoices({ ...LOCK, fields: ['updated_at'] }))?.message
      ).toContain('is a system field')
    })

    test('refuses an except naming a field the table does not declare', () => {
      const { fields: _fields, ...blanket } = LOCK as Extract<BusinessRule, { kind: 'lock' }>
      const error = validateBusinessRules(invoices({ ...blanket, except: ['stauts'] }))
      expect(error?.message).toContain('"stauts" is not a field of this table')
      expect(error?.path).toEqual(['rules', '0', 'except'])
    })
  })

  describe('transition', () => {
    test('refuses a transition on a field that is not a single-select or a status', () => {
      const error = validateBusinessRules(invoices({ ...FLOW, field: 'number' }))
      expect(error?.message).toContain('is a single-line-text field')
      expect(error?.path).toEqual(['rules', '0', 'field'])
    })

    test('accepts a transition on a status field', () => {
      const table = {
        name: 'tasks',
        fields: [{ name: 'stage', type: 'status', options: ['todo', 'done'] }],
        rules: [
          {
            name: 'stage-flow',
            kind: 'transition',
            field: 'stage',
            allow: [{ from: 'todo', to: ['done'] }],
          } as const,
        ],
      }
      expect(validateBusinessRules(table)).toBeUndefined()
    })

    test('refuses a transition on a field the table does not declare', () => {
      expect(validateBusinessRules(invoices({ ...FLOW, field: 'state' }))?.message).toContain(
        'is not a field of this table'
      )
    })

    test('refuses a from or a to value that is not one of the options', () => {
      const from = validateBusinessRules(
        invoices({ ...FLOW, allow: [{ from: 'drafted', to: ['validated'] }] })
      )
      expect(from?.message).toContain('names "drafted" in allow[].from')
      const to = validateBusinessRules(
        invoices({ ...FLOW, allow: [{ from: 'draft', to: ['approved'] }] })
      )
      expect(to?.message).toContain('names "approved" in allow[].to')
      expect(to?.path).toEqual(['rules', '0', 'allow'])
    })

    test('reads an option written as an object by its value', () => {
      expect(
        validateBusinessRules(invoices({ ...FLOW, allow: [{ from: 'validated', to: ['paid'] }] }))
      ).toBeUndefined()
    })

    test('refuses the wildcard as a destination', () => {
      expect(
        validateBusinessRules(invoices({ ...FLOW, allow: [{ from: 'draft', to: ['*'] }] }))?.message
      ).toContain('names "*" in allow[].to')
    })

    test('refuses two steps from the same value', () => {
      const error = validateBusinessRules(
        invoices({
          ...FLOW,
          allow: [
            { from: 'draft', to: ['validated'] },
            { from: 'draft', to: ['cancelled'] },
          ],
        })
      )
      expect(error?.message).toContain('lists from "draft" twice')
    })

    test('refuses an initial value that is not one of the options', () => {
      const error = validateBusinessRules(invoices({ ...FLOW, initial: ['new'] }))
      expect(error?.message).toContain('names "new" in initial')
      expect(error?.path).toEqual(['rules', '0', 'initial'])
    })

    test("refuses an initial list that leaves out the field's default", () => {
      const error = validateBusinessRules(invoices({ ...FLOW, initial: ['validated'] }))
      expect(error?.message).toContain('defaults to "draft", which initial does not allow')
    })
  })

  describe('predicates', () => {
    test('refuses a predicate naming $currentUser, in a group too', () => {
      const error = validateBusinessRules(
        invoices({
          ...LOCK,
          when: {
            conditions: [
              { field: 'status', operator: 'eq', value: 'paid' },
              { field: 'number', operator: 'eq', value: '$currentUser.id' },
            ],
          },
        })
      )
      expect(error?.message).toContain('names $currentUser')
      expect(error?.path).toEqual(['rules', '0', 'when'])
    })

    test('refuses the active scope, which names $currentUser too', () => {
      expect(
        validateBusinessRules(
          invoices({
            ...CHECK,
            require: { field: 'number', operator: 'in', value: '$currentUser.activeAssignment' },
          })
        )?.message
      ).toContain('names $currentUser')
    })

    test('refuses a predicate on a column the table does not declare', () => {
      const error = validateBusinessRules(
        invoices({ ...CHECK, require: { field: 'lines', operator: 'neq', value: 0 } })
      )
      expect(error?.message).toContain('compares "lines", which is not a field of this table')
      expect(error?.path).toEqual(['rules', '0', 'require'])
    })

    test('accepts a predicate on a system column', () => {
      expect(
        validateBusinessRules(
          invoices({ ...LOCK, when: { field: 'id', operator: 'neq', value: 0 } })
        )
      ).toBeUndefined()
    })

    test('refuses a value the field never stores, with the row rules advice', () => {
      const error = validateBusinessRules(
        invoices({ ...CHECK, require: { field: 'amount', operator: 'neq', value: '0' } })
      )
      expect(error?.message).toContain('rule "validated-needs-lines" on "amount"')
      expect(error?.message).toContain('write 0 as a number')
    })

    test('refuses a one-of value that is not one of the options, in the if too', () => {
      const error = validateBusinessRules(
        invoices({ ...CHECK, if: { field: 'status', operator: 'eq', value: 'Validated' } })
      )
      expect(error?.message).toContain('compares "status" with "Validated"')
      expect(error?.path).toEqual(['rules', '0', 'if'])
    })

    test('leaves a predicate across a relationship to the chain check', () => {
      expect(
        validateBusinessRules(
          invoices({ ...LOCK, when: { field: 'customer.blocked', operator: 'eq', value: true } })
        )
      ).toBeUndefined()
    })
  })
})

describe('validateBusinessRuleChains', () => {
  const customers = {
    name: 'customers',
    fields: [{ name: 'blocked', type: 'checkbox' }],
  }

  test('accepts a predicate one many-to-one relationship deep', () => {
    const table = invoices({
      ...LOCK,
      when: { field: 'customer.blocked', operator: 'eq', value: true },
    })
    expect(validateBusinessRuleChains([table, customers])).toBeUndefined()
  })

  test('refuses a predicate naming no column of the related table', () => {
    const table = invoices({
      ...LOCK,
      when: { field: 'customer.blockd', operator: 'eq', value: true },
    })
    const message = validateBusinessRuleChains([table, customers])
    expect(message).toContain('Table "invoices": rule on "customer.blockd" cannot be followed')
  })

  test('refuses a chain whose first part is not a relationship', () => {
    const table = invoices({ ...CHECK, require: { field: 'number.x', operator: 'eq', value: 1 } })
    expect(validateBusinessRuleChains([table, customers])).toContain('cannot be followed')
  })

  test('accepts tables with no rules', () => {
    expect(validateBusinessRuleChains([customers])).toBeUndefined()
  })
})

describe('validateBusinessRuleAppReferences', () => {
  test('accepts a built-in or declared exempt role', () => {
    const app = {
      auth: { roles: [{ name: 'accountant' }] },
      tables: [invoices({ ...LOCK, exemptRoles: ['admin', 'accountant'] })],
    }
    expect(validateBusinessRuleAppReferences(app)).toBeUndefined()
  })

  test('refuses an exempt role the app does not declare', () => {
    const app = { tables: [invoices({ ...LOCK, exemptRoles: ['accountant'] })] }
    expect(validateBusinessRuleAppReferences(app)).toContain(
      'rule "invoice-frozen" exempts the role "accountant", which the app does not declare'
    )
  })

  test('accepts a $t: message every language translates', () => {
    const app = {
      languages: {
        translations: { en: { locked: 'Locked.' }, fr: { locked: 'Verrouillée.' } },
      },
      tables: [invoices({ ...LOCK, message: '$t:locked' })],
    }
    expect(validateBusinessRuleAppReferences(app)).toBeUndefined()
  })

  test('refuses a $t: message one language leaves untranslated', () => {
    const app = {
      languages: { translations: { en: { locked: 'Locked.' }, fr: {} } },
      tables: [invoices({ ...LOCK, message: '$t:locked' })],
    }
    expect(validateBusinessRuleAppReferences(app)).toContain(
      'which the "fr" translations do not define'
    )
  })

  test('refuses a $t: message in an app with no translations', () => {
    expect(
      validateBusinessRuleAppReferences({
        tables: [invoices({ ...CHECK, message: '$t:needLines' })],
      })
    ).toContain('declares no languages.translations')
  })
})

describe('businessRuleNotices', () => {
  test('notes a lock over every field that also freezes the field a transition moves', () => {
    const { fields: _fields, ...blanket } = LOCK as Extract<BusinessRule, { kind: 'lock' }>
    expect(businessRuleNotices(invoices(blanket, FLOW))).toEqual([
      'Table "invoices": lock "invoice-frozen" covers every field, so "status" cannot move once a record is locked — add "status" to the lock\'s except if it should',
    ])
  })

  test('says nothing when the lock leaves the moved field out or names its fields', () => {
    const { fields: _fields, ...blanket } = LOCK as Extract<BusinessRule, { kind: 'lock' }>
    expect(businessRuleNotices(invoices({ ...blanket, except: ['status'] }, FLOW))).toEqual([])
    expect(businessRuleNotices(invoices(LOCK, FLOW))).toEqual([])
  })
})
