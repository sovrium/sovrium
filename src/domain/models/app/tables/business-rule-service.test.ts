/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { defaultLanguageTranslator } from '@/domain/models/app/languages/translation-resolver'
import {
  bareRuleContext,
  lockedFieldWriteViolations,
  locksOf,
  ruleColumnsOf,
  ruleViolations,
  ruleWhensOf,
  rowAsRestored,
  rulesNeedLookups,
  tableDeclaresRules,
  translatedLocks,
} from './business-rule-service'
import { chainLeafKey } from './row-rule-chain-service'
import type { ReaderFacts } from './row-level-evaluator-service'
import type { BusinessRule } from './rules'
import type { App } from '@/domain/models/app'

const ctx: ReaderFacts = {
  userId: 'u1',
  email: undefined,
  role: 'member',
  isUnrestricted: false,
  assignments: new Map(),
}

const frozen = {
  name: 'invoice-frozen',
  kind: 'lock',
  when: { field: 'status', operator: 'in', value: ['validated', 'paid'] },
  fields: ['number', 'amount'],
  message: 'Frozen.',
  exemptRoles: ['accountant'],
} as const satisfies BusinessRule

const kept = {
  name: 'invoice-kept',
  kind: 'lock',
  when: { field: 'status', operator: 'eq', value: 'paid' },
  blocks: ['delete'],
  message: 'Kept.',
} as const satisfies BusinessRule

const sealed = {
  name: 'invoice-sealed',
  kind: 'lock',
  when: { field: 'status', operator: 'eq', value: 'validated' },
  except: ['status'],
} as const satisfies BusinessRule

const flow = {
  name: 'invoice-flow',
  kind: 'transition',
  field: 'status',
  initial: ['draft'],
  allow: [
    { from: 'draft', to: ['validated'] },
    { from: 'validated', to: ['paid', 'draft'] },
    { from: '*', to: ['cancelled'] },
  ],
  message: 'Flow.',
} as const satisfies BusinessRule

const needsLines = {
  name: 'needs-lines',
  kind: 'validate',
  on: ['update'],
  if: { field: 'status', operator: 'eq', value: 'validated' },
  require: { field: 'line_count', operator: 'neq', value: 0 },
  message: 'Needs lines.',
} as const satisfies BusinessRule

const parentLock = {
  name: 'lines-frozen',
  kind: 'lock',
  when: { field: 'invoice.status', operator: 'eq', value: 'validated' },
} as const satisfies BusinessRule

const appWith = (rules: readonly BusinessRule[], extra: object = {}): App =>
  ({
    name: 'billing',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text' },
          { id: 2, name: 'amount', type: 'decimal' },
          { id: 3, name: 'customer', type: 'single-line-text', label: 'Customer' },
          { id: 4, name: 'status', type: 'single-select', options: ['draft', 'validated'] },
          { id: 5, name: 'line_count', type: 'count', relationshipField: 'lines' },
          { id: 6, name: 'invoice', type: 'relationship', relatedTable: 'invoices' },
        ],
        rules,
        ...extra,
      },
    ],
  }) as unknown as App

type Row = Readonly<Record<string, unknown>>

const judge = (
  rules: readonly BusinessRule[],
  op: 'create' | 'update' | 'delete' | 'restore',
  rows: { readonly existing: Row; readonly change: Row },
  role = 'member'
) => ruleViolations(appWith(rules), 'invoices', { role }, { op, ...rows, ctx })

const restore = (rules: readonly BusinessRule[], existing: Row, role = 'member') =>
  judge(rules, 'restore', { existing, change: {} }, role)

describe('ruleViolations: restore', () => {
  const paid = { number: 'F-1', amount: '1250.00', status: 'paid', line_count: 0 }

  test('a lock blocking delete refuses it while the row matches, without a field', () => {
    expect(restore([kept], paid)).toEqual([{ rule: 'invoice-kept', message: 'Kept.' }])
    expect(restore([kept], { ...paid, status: 'draft' })).toEqual([])
  })

  test('a lock on fields alone, and a transition, never refuse it', () => {
    expect(restore([frozen, sealed, flow], { ...paid, status: 'validated' })).toEqual([])
  })

  test('a validation judging updates refuses a row that breaks it, without a field', () => {
    expect(restore([needsLines], { ...paid, status: 'validated' })).toEqual([
      { rule: 'needs-lines', message: 'Needs lines.' },
    ])
  })

  test('a validation judging creates only lets it through', () => {
    const createOnly = { ...needsLines, on: ['create'] } as const satisfies BusinessRule
    expect(restore([createOnly], { ...paid, status: 'validated' })).toEqual([])
  })

  test('an exempt role restores what the lock keeps', () => {
    expect(restore([{ ...kept, exemptRoles: ['accountant'] }], paid, 'accountant')).toEqual([])
  })
})

describe('ruleViolations: lock', () => {
  const validated = { number: 'F-1', amount: '1250.00', status: 'validated' }

  test('refuses a changed locked field, naming it, and binds an admin', () => {
    expect(
      judge([frozen], 'update', { existing: validated, change: { number: 'F-9' } }, 'admin')
    ).toEqual([{ rule: 'invoice-frozen', field: 'number', message: 'Frozen.' }])
  })

  test('passes a locked field re-sent with its stored value, compared as a number', () => {
    expect(
      judge([frozen], 'update', { existing: validated, change: { number: 'F-1', amount: 1250 } })
    ).toEqual([])
  })

  test('passes a record the lock does not match, a create, and an exempt role', () => {
    expect(
      judge([frozen], 'update', {
        existing: { ...validated, status: 'draft' },
        change: { number: 'X' },
      })
    ).toEqual([])
    expect(
      judge([frozen], 'create', { existing: {}, change: { number: 'X', status: 'validated' } })
    ).toEqual([])
    expect(
      judge([frozen], 'update', { existing: validated, change: { number: 'X' } }, 'accountant')
    ).toEqual([])
  })

  test('a lock with except locks every writable field but those, with the default message', () => {
    expect(
      judge([sealed], 'update', { existing: validated, change: { customer: 'Durand' } })
    ).toEqual([
      {
        rule: 'invoice-sealed',
        field: 'customer',
        message: 'Customer can no longer be changed.',
      },
    ])
    expect(judge([sealed], 'update', { existing: validated, change: { status: 'paid' } })).toEqual(
      []
    )
  })

  test('a default message names a field by its label, else by its name made readable', () => {
    const dates = {
      name: 'dates-fixed',
      kind: 'lock',
      when: { field: 'status', operator: 'eq', value: 'validated' },
      fields: ['line_count', 'customer'],
    } as const satisfies BusinessRule
    expect(
      judge([dates], 'update', { existing: validated, change: { customer: 'Durand' } })
    ).toEqual([
      { rule: 'dates-fixed', field: 'customer', message: 'Customer can no longer be changed.' },
    ])
    expect(judge([dates], 'update', { existing: validated, change: { line_count: 3 } })).toEqual([
      { rule: 'dates-fixed', field: 'line_count', message: 'Line count can no longer be changed.' },
    ])
  })

  test('a default message keeps a $t: label for the translator to resolve', () => {
    const app = {
      name: 'billing',
      languages: {
        default: 'en',
        supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
        translations: { en: { 'fields.paid': 'Payment date' } },
      },
      tables: [
        {
          id: 1,
          name: 'invoices',
          fields: [
            { id: 1, name: 'status', type: 'single-line-text' },
            { id: 2, name: 'paid_at', type: 'date', label: '$t:fields.paid' },
          ],
          rules: [
            {
              name: 'paid-fixed',
              kind: 'lock',
              when: { field: 'status', operator: 'eq', value: 'paid' },
              fields: ['paid_at'],
            },
          ],
        },
      ],
    } as unknown as App
    const [violation] = ruleViolations(
      app,
      'invoices',
      { role: 'member' },
      { op: 'update', existing: { status: 'paid' }, change: { paid_at: '2026-10-30' }, ctx }
    )
    expect(violation?.message).toBe('$t:fields.paid can no longer be changed.')
    expect(defaultLanguageTranslator(app.languages)(violation?.message ?? '')).toBe(
      'Payment date can no longer be changed.'
    )
  })

  test('a default message speaks of the record for a whole-record lock and a delete', () => {
    const whole = {
      name: 'closed',
      kind: 'lock',
      when: { field: 'status', operator: 'eq', value: 'validated' },
      blocks: ['update', 'delete'],
    } as const satisfies BusinessRule
    const record = 'This record can no longer be changed.'
    expect(
      judge([whole], 'update', { existing: validated, change: { customer: 'Durand' } })
    ).toEqual([{ rule: 'closed', field: 'customer', message: record }])
    expect(judge([whole], 'delete', { existing: validated, change: {} })).toEqual([
      { rule: 'closed', message: record },
    ])
    expect(
      locksOf({
        app: appWith([whole]),
        tableName: 'invoices',
        reader: {},
        existing: validated,
        ctx,
      })
    ).toMatchObject({ reasons: { '*': record }, delete: true, deleteReason: record })
  })

  test('a lock blocking delete refuses deleting a matching row without naming a field', () => {
    expect(judge([kept], 'delete', { existing: { status: 'paid' }, change: {} })).toEqual([
      { rule: 'invoice-kept', message: 'Kept.' },
    ])
    expect(
      judge([kept], 'update', { existing: { status: 'paid' }, change: { number: 'X' } })
    ).toEqual([])
  })
})

describe('ruleViolations: transition', () => {
  test('allows a listed move, refuses another, and passes an unchanged or absent field', () => {
    expect(
      judge([flow], 'update', { existing: { status: 'validated' }, change: { status: 'paid' } })
    ).toEqual([])
    expect(
      judge([flow], 'update', { existing: { status: 'draft' }, change: { status: 'paid' } })
    ).toEqual([{ rule: 'invoice-flow', field: 'status', message: 'Flow.' }])
    expect(
      judge([flow], 'update', { existing: { status: 'paid' }, change: { status: 'paid' } })
    ).toEqual([])
    expect(
      judge([flow], 'update', { existing: { status: 'paid' }, change: { customer: 'x' } })
    ).toEqual([])
  })

  test('* reaches its destinations from any value, an empty one included', () => {
    expect(
      judge([flow], 'update', { existing: { status: null }, change: { status: 'cancelled' } })
    ).toEqual([])
    expect(
      judge([flow], 'update', { existing: { status: null }, change: { status: 'paid' } })
    ).toHaveLength(1)
  })

  test('a create must start on an initial value', () => {
    expect(judge([flow], 'create', { existing: {}, change: { status: 'draft' } })).toEqual([])
    expect(judge([flow], 'create', { existing: {}, change: { status: 'validated' } })).toHaveLength(
      1
    )
  })
})

describe('ruleViolations: validate', () => {
  test('refuses an update after which require fails, reading a count returned as text', () => {
    expect(
      judge([needsLines], 'update', {
        existing: { status: 'draft', line_count: '0' },
        change: { status: 'validated' },
      })
    ).toEqual([{ rule: 'needs-lines', field: 'line_count', message: 'Needs lines.' }])
    expect(
      judge([needsLines], 'update', {
        existing: { status: 'draft', line_count: '1' },
        change: { status: 'validated' },
      })
    ).toEqual([])
  })

  test('skips a row outside if, and a write outside on', () => {
    expect(
      judge([needsLines], 'update', { existing: { line_count: 0 }, change: { customer: 'x' } })
    ).toEqual([])
    expect(
      judge([needsLines], 'create', { existing: {}, change: { status: 'validated' } })
    ).toEqual([])
  })

  test('lists every rule a write breaks', () => {
    const both = judge([frozen, needsLines], 'update', {
      existing: { status: 'validated', line_count: 0 },
      change: {
        number: 'X',
      },
    })
    expect(both.map((violation) => violation.rule)).toEqual(['invoice-frozen', 'needs-lines'])
  })
})

describe('locksOf', () => {
  const validated = { number: 'F-1', status: 'validated' }

  test('names the locked fields, the delete lock, the next values and the reasons', () => {
    const app = appWith([frozen, { ...kept, when: frozen.when }, flow])
    expect(
      locksOf({
        app: app,
        tableName: 'invoices',
        reader: { role: 'member' },
        existing: validated,
        ctx,
      })
    ).toEqual({
      fields: ['number', 'amount'],
      delete: true,
      deleteReason: 'Kept.',
      next: { status: ['paid', 'draft', 'cancelled'] },
      reasons: { number: 'Frozen.', amount: 'Frozen.' },
    })
  })

  test('an exempt reader keeps only the rules that bind her', () => {
    const app = appWith([frozen, flow])
    expect(
      locksOf({
        app: app,
        tableName: 'invoices',
        reader: { role: 'accountant' },
        existing: validated,
        ctx,
      })
    ).toEqual({
      fields: [],
      next: { status: ['paid', 'draft', 'cancelled'] },
    })
  })

  test('is absent when nothing is locked, and on a table without rules', () => {
    expect(
      locksOf({
        app: appWith([frozen]),
        tableName: 'invoices',
        reader: { role: 'member' },
        existing: { status: 'draft' },
        ctx,
      })
    ).toBeUndefined()
    expect(
      locksOf({
        app: appWith([]),
        tableName: 'invoices',
        reader: { role: 'member' },
        existing: validated,
        ctx,
      })
    ).toBeUndefined()
  })

  test('a whole-record lock reads *, and a list skips a rule reading another record', () => {
    const whole = { ...sealed, except: undefined } as unknown as BusinessRule
    expect(
      locksOf({
        app: appWith([whole]),
        tableName: 'invoices',
        reader: {},
        existing: validated,
        ctx,
      })?.fields
    ).toBe('*')
    expect(
      locksOf({
        app: appWith([parentLock]),
        tableName: 'invoices',
        reader: {},
        existing: validated,
        ctx,
        ownColumnsOnly: true,
      })
    ).toBeUndefined()
  })

  test('never names a field the reader may not read', () => {
    const app = appWith([frozen], {
      permissions: { read: 'all', fields: [{ field: 'amount', read: ['admin'] }] },
    })
    expect(
      locksOf({
        app: app,
        tableName: 'invoices',
        reader: { role: 'member' },
        existing: validated,
        ctx,
      })
    ).toEqual({
      fields: ['number'],
      reasons: { number: 'Frozen.' },
    })
  })
})

describe('rule shape helpers', () => {
  const table = appWith([frozen, flow, needsLines, parentLock]).tables?.[0]

  test('ruleWhensOf lists every predicate the rules judge', () => {
    expect(ruleWhensOf(table)).toHaveLength(4)
  })

  test('ruleColumnsOf lists the columns read, a hop as its relationship', () => {
    expect([...ruleColumnsOf(table)].sort()).toEqual(
      ['amount', 'invoice', 'line_count', 'number', 'status'].sort()
    )
  })

  test('rulesNeedLookups only for a rule reading another record', () => {
    expect(rulesNeedLookups(table)).toBe(true)
    expect(rulesNeedLookups(appWith([frozen]).tables?.[0])).toBe(false)
  })
})

/** A stand-in translator: what the reasons pass through is the caller's to choose. */
const shout = (text: string) => text.toUpperCase()

describe('the helpers every rule consumer shares', () => {
  test('tableDeclaresRules answers per table', () => {
    expect(tableDeclaresRules(appWith([frozen]), 'invoices')).toBe(true)
    expect(tableDeclaresRules(appWith([]), 'invoices')).toBe(false)
    expect(tableDeclaresRules(appWith([frozen]), 'customers')).toBe(false)
  })

  test('bareRuleContext carries the id and role only, never unrestricted', () => {
    expect(bareRuleContext('u1', 'admin')).toEqual({
      userId: 'u1',
      email: undefined,
      role: 'admin',
      isUnrestricted: false,
      assignments: new Map(),
    })
    expect(bareRuleContext('', undefined).role).toBe('')
  })

  test('translatedLocks translates every reason and leaves a block without reasons alone', () => {
    expect(translatedLocks({ fields: ['number'], reasons: { number: 'Frozen.' } }, shout)).toEqual({
      fields: ['number'],
      reasons: { number: 'FROZEN.' },
    })
    const bare = { fields: [], next: { status: ['paid'] } } as const
    expect(translatedLocks(bare, shout)).toBe(bare)
    expect(translatedLocks({ fields: [], delete: true, deleteReason: 'Kept.' }, shout)).toEqual({
      fields: [],
      delete: true,
      deleteReason: 'KEPT.',
    })
  })
})

describe('a rule reading a checkbox', () => {
  const archivedLock = {
    name: 'archived-frozen',
    kind: 'lock',
    when: { field: 'archived', operator: 'eq', value: true },
    fields: ['number'],
    message: 'An archived invoice is frozen.',
  } as const satisfies BusinessRule
  const app = {
    name: 'billing',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text' },
          { id: 2, name: 'archived', type: 'checkbox' },
        ],
        rules: [archivedLock],
      },
    ],
  } as unknown as App

  const refusals = (archived: unknown) =>
    ruleViolations(
      app,
      'invoices',
      { role: 'member' },
      { op: 'update', existing: { number: 'F-1', archived }, change: { number: 'F-2' }, ctx }
    ).map((violation) => violation.rule)

  test('matches the box ticked as either engine stores it', () => {
    expect(refusals(true)).toEqual(['archived-frozen'])
    // SQLite reads a ticked checkbox back as `1`, possibly a bigint; PostgreSQL's text form is `t`.
    expect(refusals(1)).toEqual(['archived-frozen'])
    expect(refusals(BigInt(1))).toEqual(['archived-frozen'])
    expect(refusals('t')).toEqual(['archived-frozen'])
  })

  test('does not match the box unticked or never set', () => {
    expect(refusals(false)).toEqual([])
    expect(refusals(0)).toEqual([])
    expect(refusals(null)).toEqual([])
  })

  test('locks the field on the read as on the write', () => {
    const existing = { number: 'F-1', archived: 1 }
    const reader = { role: 'member' }
    expect(locksOf({ app, tableName: 'invoices', reader, existing, ctx })?.fields).toEqual([
      'number',
    ])
  })
})

describe('rowAsRestored', () => {
  test('takes a trashed row out of the trash', () => {
    expect(
      rowAsRestored({ id: 1, deleted_at: '2026-01-01', deleted_by: 'u1', status: 'x' })
    ).toEqual({ id: 1, deleted_at: null, deleted_by: null, status: 'x' })
  })

  test('leaves deleted_by out when the table has none', () => {
    expect(rowAsRestored({ id: 1, deleted_at: '2026-01-01' })).toEqual({ id: 1, deleted_at: null })
  })

  test('answers undefined for a live, missing or trash-less row', () => {
    expect(rowAsRestored({ id: 1, deleted_at: null })).toBeUndefined()
    expect(rowAsRestored({ id: 1 })).toBeUndefined()
    expect(rowAsRestored(null)).toBeUndefined()
    expect(rowAsRestored(undefined)).toBeUndefined()
  })
})

/** The locks a colour on each of `fields` meets, judged as a write of each. */
const colours = (fields: readonly string[], existing: Row, role = 'member') =>
  lockedFieldWriteViolations(
    appWith([frozen, sealed, kept]),
    'invoices',
    { role },
    {
      existing,
      fields,
      ctx,
    }
  )

describe('lockedFieldWriteViolations: a colour judged as a write of its field', () => {
  test('a colour on a field a holding lock freezes meets that lock, whatever value the field holds', () => {
    expect(colours(['amount'], { status: 'paid', amount: 10 })).toEqual([
      { rule: 'invoice-frozen', field: 'amount', message: 'Frozen.' },
    ])
  })

  test('a field the lock leaves free, a lock that does not hold, and an exempt role colour freely', () => {
    expect(colours(['customer'], { status: 'paid' })).toEqual([])
    expect(colours(['amount'], { status: 'draft' })).toEqual([])
    expect(colours(['amount'], { status: 'paid' }, 'accountant')).toEqual([])
  })

  test('a lock that only keeps the record from being deleted leaves its colours alone', () => {
    expect(colours(['number'], { status: 'paid' }).map((v) => v.rule)).toEqual(['invoice-frozen'])
    expect(
      lockedFieldWriteViolations(
        appWith([kept]),
        'invoices',
        { role: 'member' },
        {
          existing: { status: 'paid' },
          fields: ['number'],
          ctx,
        }
      )
    ).toEqual([])
  })
})

describe('a rule on a field holding several values', () => {
  const extra = {
    fields: [
      { id: 1, name: 'number', type: 'single-line-text' },
      { id: 2, name: 'approvers', type: 'user', allowMultiple: true },
      {
        id: 3,
        name: 'labels',
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      },
    ],
  }
  const labelled = { field: 'labels', operator: 'neq', value: 1 } as const
  const judged = (
    rule: BusinessRule,
    write: { readonly change: Row; readonly replacesLinks?: boolean },
    existing: Row
  ) =>
    ruleViolations(
      appWith([rule], extra),
      'invoices',
      { role: 'member' },
      {
        op: 'update',
        existing,
        ctx: { ...ctx, chainMatches: new Map([[chainLeafKey(labelled), [7]]]) },
        ...write,
      }
    ).map((violation) => violation.rule)

  test('a lock reads the people the record names', () => {
    const lock = {
      name: 'signed-off',
      kind: 'lock',
      when: { field: 'approvers', operator: 'eq', value: 'u9' },
    } as const satisfies BusinessRule
    const change = { number: 'X' }
    expect(judged(lock, { change }, { approvers: ['u2', 'u9'] })).toEqual(['signed-off'])
    expect(judged(lock, { change }, { approvers: ['u2'] })).toEqual([])
  })

  test('a check on links reads those the record keeps and those the update sends', () => {
    const check = {
      name: 'no-confidential',
      kind: 'validate',
      on: ['update'],
      require: labelled,
      message: 'Never confidential.',
    } as const satisfies BusinessRule
    const broken = ['no-confidential']
    expect(judged(check, { change: { number: 'X' } }, { id: 7 })).toEqual([])
    expect(judged(check, { change: { labels: ['2'] } }, { id: 7 })).toEqual([])
    expect(judged(check, { change: { labels: ['1'] } }, { id: 7 })).toEqual(broken)
    expect(judged(check, { change: { labels: ['2'] } }, { id: 8 })).toEqual(broken)
    const replacing = { change: { labels: ['2'] }, replacesLinks: true }
    expect(judged(check, replacing, { id: 8 })).toEqual([])
    expect(rulesNeedLookups(appWith([check], extra).tables?.[0])).toBe(true)
  })
})

const visitsLockedOn = (value: unknown) =>
  ({
    name: 'desk',
    tables: [
      {
        id: 1,
        name: 'visits',
        fields: [
          { id: 1, name: 'note', type: 'single-line-text' },
          { id: 2, name: 'held_on', type: 'formula', formula: 'day', resultType: 'date' },
          { id: 3, name: 'spent', type: 'rollup', relationshipField: 'c', relatedField: 'fee' },
          { id: 4, name: 'due', type: 'formula', formula: 'spent * 2' },
        ],
        rules: [
          { name: 'held', kind: 'lock', when: { field: 'held_on', operator: 'eq', value } },
          { name: 'due', kind: 'lock', when: { field: 'due', operator: 'eq', value: '750' } },
        ],
      },
    ],
  }) as unknown as App

const refusedBy = (value: unknown, existing: Readonly<Record<string, unknown>>) =>
  ruleViolations(
    visitsLockedOn(value),
    'visits',
    { role: 'member' },
    { op: 'update', existing, change: { note: 'later' }, ctx }
  ).map(({ rule }) => rule)

describe('a rule on a worked out field', () => {
  test('is compared as a plain one, whatever its kind', () => {
    expect(refusedBy('2026-03-01', { held_on: '2026-03-01' })).toEqual(['held'])
    expect(refusedBy('2026-3-1', { held_on: '2026-03-01' })).toEqual([])
    expect(refusedBy('2026-03-01', { due: 750 })).toEqual(['due'])
    expect(refusedBy('2026-03-01', { due: 10 })).toEqual([])
  })
})
