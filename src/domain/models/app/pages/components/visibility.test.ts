/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CALLER_CAPABILITIES, CallerCapabilitySchema, VisibilitySchema } from './visibility'

describe('VisibilitySchema', () => {
  test('should accept authenticated visibility', () => {
    const result = Schema.decodeSync(VisibilitySchema)({
      when: 'authenticated',
    })
    expect(result.when).toBe('authenticated')
  })

  test('should accept a boolean condition value for a yes/no session field', () => {
    const result = Schema.decodeSync(VisibilitySchema)({
      when: 'authenticated',
      condition: { field: '$user.twoFactorEnabled', operator: 'eq', value: true },
    })
    expect(result.condition?.value).toBe(true)
  })

  test('should keep a string condition value a string', () => {
    const result = Schema.decodeSync(VisibilitySchema)({
      condition: { field: '$user.role', operator: 'neq', value: 'true' },
    })
    expect(result.condition?.value).toBe('true')
  })

  test('should refuse a condition value that is neither a string nor a boolean', () => {
    expect(() =>
      Schema.decodeUnknownSync(VisibilitySchema)({
        condition: { field: '$user.twoFactorEnabled', operator: 'eq', value: 1 },
      })
    ).toThrow()
  })

  test('should accept unauthenticated visibility', () => {
    const result = Schema.decodeSync(VisibilitySchema)({
      when: 'unauthenticated',
    })
    expect(result.when).toBe('unauthenticated')
  })

  test('should accept role-based visibility', () => {
    const result = Schema.decodeSync(VisibilitySchema)({
      roles: ['admin', 'editor'],
    })
    expect(result.roles).toEqual(['admin', 'editor'])
  })

  test('should accept combined when + roles', () => {
    const result = Schema.decodeSync(VisibilitySchema)({
      when: 'authenticated',
      roles: ['admin'],
    })
    expect(result.when).toBe('authenticated')
    expect(result.roles).toEqual(['admin'])
  })

  test('should accept empty object (no constraints)', () => {
    const result = Schema.decodeSync(VisibilitySchema)({})
    expect(result.when).toBeUndefined()
    expect(result.roles).toBeUndefined()
  })

  test('should reject invalid when value', () => {
    expect(() =>
      Schema.decodeUnknownSync(VisibilitySchema)({
        when: 'admin',
      })
    ).toThrow()
  })

  test('should reject empty roles array', () => {
    expect(() =>
      Schema.decodeSync(VisibilitySchema)({
        roles: [],
      })
    ).toThrow()
  })
})

describe('CallerCapabilitySchema', () => {
  test('admits exactly the three documented powers', () => {
    expect(CALLER_CAPABILITIES).toEqual(['admin-console', 'administer-accounts', 'edit-operations'])
    for (const capability of CALLER_CAPABILITIES) {
      expect(Schema.decodeSync(CallerCapabilitySchema)(capability)).toBe(capability)
    }
  })

  test('refuses an undeclared power rather than leaving it permanently unmet', () => {
    // The whole point of the closed set: a typo is a decode error naming every
    // accepted value, not a component that silently never renders.
    expect(() => Schema.decodeUnknownSync(CallerCapabilitySchema)('administer-account')).toThrow()
    expect(() => Schema.decodeUnknownSync(CallerCapabilitySchema)('admin')).toThrow()
  })
})

describe('VisibilitySchema — caller capability', () => {
  test('accepts a component gated on a caller capability alone', () => {
    const result = Schema.decodeSync(VisibilitySchema)({ capability: 'administer-accounts' })
    expect(result.capability).toBe('administer-accounts')
  })

  test('composes with when and roles, which is the AND the siblings already use', () => {
    const result = Schema.decodeSync(VisibilitySchema)({
      when: 'authenticated',
      roles: ['admin'],
      capability: 'admin-console',
    })
    expect(result.when).toBe('authenticated')
    expect(result.capability).toBe('admin-console')
  })

  test('stays absent when undeclared, so every existing config decodes unchanged', () => {
    const result = Schema.decodeSync(VisibilitySchema)({ when: 'authenticated' })
    expect(result.capability).toBeUndefined()
  })

  test('refuses an unknown capability at decode', () => {
    expect(() => Schema.decodeUnknownSync(VisibilitySchema)({ capability: 'superuser' })).toThrow()
  })
})

describe('VisibilitySchema — the host-config gate', () => {
  const decode = Schema.decodeUnknownSync(VisibilitySchema)

  test('accepts a capability the host app must declare', () => {
    expect(decode({ declares: 'automations' }).declares).toBe('automations')
  })

  test('accepts the negation, which is the empty-state half of an alternating body', () => {
    expect(decode({ unlessDeclares: 'automations' }).unlessDeclares).toBe('automations')
  })

  test('reuses the page-capability set verbatim rather than a second copy', () => {
    // One closed set and one predicate table, so the page-level and
    // component-level gates cannot drift into disagreeing about what
    // "declares automations" means.
    expect(decode({ declares: 'auth.apiKeys' }).declares).toBe('auth.apiKeys')
    expect(decode({ declares: 'analytics' }).declares).toBe('analytics')
  })

  test('refuses a capability outside the closed set, naming the offender', () => {
    // An open string would be a component that silently never renders, with
    // nothing anywhere saying why.
    expect(() => decode({ declares: 'automation' })).toThrow(/PageCapability/)
    expect(() => decode({ unlessDeclares: 'agent' })).toThrow(/PageCapability/)
  })

  test('composes with the CALLER gate — the two ask about different subjects', () => {
    const result = decode({ capability: 'admin-console', declares: 'automations' })
    expect(result.capability).toBe('admin-console')
    expect(result.declares).toBe('automations')
  })
})

describe('VisibilitySchema.unlessCapability (the negated caller gate)', () => {
  const decode = Schema.decodeUnknownSync(VisibilitySchema)

  test('accepts each power from the same closed set as capability', () => {
    for (const capability of CALLER_CAPABILITIES) {
      expect(decode({ unlessCapability: capability }).unlessCapability).toBe(capability)
    }
  })

  test('composes with the positive gate on a different power', () => {
    // A console viewer: reaches the console, lacks the operational writes.
    const result = decode({ capability: 'admin-console', unlessCapability: 'edit-operations' })
    expect(result.capability).toBe('admin-console')
    expect(result.unlessCapability).toBe('edit-operations')
  })

  test('stays absent when undeclared, so every existing config decodes unchanged', () => {
    expect(decode({ capability: 'edit-operations' }).unlessCapability).toBeUndefined()
  })

  test('refuses a power outside the closed set, naming the set', () => {
    expect(() => decode({ unlessCapability: 'viewer' })).toThrow(/CallerCapability/)
    expect(() => decode({ unlessCapability: 'edit-operation' })).toThrow()
  })
})

describe('VisibilitySchema.record (per-row gate)', () => {
  const decode = Schema.decodeUnknownSync(VisibilitySchema)

  test('accepts a field predicate spelled in the shared operator vocabulary', () => {
    expect(decode({ record: { field: 'declared', eq: false } }).record).toEqual({
      field: 'declared',
      eq: false,
    })
    expect(decode({ record: { field: 'status', in: ['expiring', 'expired'] } }).record).toEqual({
      field: 'status',
      in: ['expiring', 'expired'],
    })
  })

  test('accepts the presence flags, the one way to ask "does this row have a value"', () => {
    expect(decode({ record: { field: 'phone', isNotEmpty: true } }).record).toEqual({
      field: 'phone',
      isNotEmpty: true,
    })
    expect(decode({ record: { field: 'phone', isEmpty: true } }).record).toEqual({
      field: 'phone',
      isEmpty: true,
    })
    expect(() => decode({ record: { field: 'phone', isEmpty: false } })).toThrow()
  })

  test('composes with the session gates rather than replacing them', () => {
    // They answer different questions — `condition` reads `$user.*` once per
    // request, `record` reads the bound row once per row — so a component may
    // carry both and both must pass.
    const result = decode({
      when: 'authenticated',
      condition: { field: '$user.plan', operator: 'eq', value: 'premium' },
      record: { field: 'declared', eq: false },
    })
    expect(result.when).toBe('authenticated')
    expect(result.condition?.value).toBe('premium')
    expect(result.record?.field).toBe('declared')
  })

  test('requires the field name — a predicate with no subject names nothing', () => {
    expect(() => decode({ record: { eq: false } })).toThrow()
  })

  test('DROPS an operator outside the shared vocabulary at THIS level', () => {
    // Effect's non-strict Struct discards an unknown key, so a misspelled
    // operator decodes here to a predicate with nothing but `field` — which
    // `matchesConditionOperators` treats as "matches everything". Two other
    // layers close that: the excess-property reporter refuses the unknown key
    // by name on the BOOT path, and `collectPageBindingViolations` refuses the
    // operator-less residue this decode produces. Neither can live on this node
    // — a `Schema.check` wrapping it would re-key the published property
    // universe (see the header of `page-binding-validation.ts`).
    expect(decode({ record: { field: 'declared', exists: true } }).record).toEqual({
      field: 'declared',
    })
  })

  test('is optional — an unqualified visibility block still decodes', () => {
    expect(decode({ when: 'authenticated' }).record).toBeUndefined()
  })
})

describe('VisibilitySchema — the per-element gate inside a repeat', () => {
  const decode = Schema.decodeUnknownSync(VisibilitySchema)

  test('accepts a predicate on the element, in the shared vocabulary', () => {
    expect(decode({ item: { field: 'status', eq: 'failed' } }).item).toEqual({
      field: 'status',
      eq: 'failed',
    })
    expect(decode({ item: { field: 'status.raw', neq: 'failed' } }).item).toEqual({
      field: 'status.raw',
      neq: 'failed',
    })
  })

  test('keeps the element and the bound record apart: both may sit on one component', () => {
    const result = decode({
      record: { field: 'failureKind', eq: 'step' },
      item: { field: 'status', eq: 'failed' },
    })
    expect(result.record?.field).toBe('failureKind')
    expect(result.item?.field).toBe('status')
  })

  test('requires the field name, as the record gate does', () => {
    expect(() => decode({ item: { eq: 'failed' } })).toThrow()
  })

  test('is optional — every existing visibility block decodes unchanged', () => {
    expect(decode({ record: { field: 'declared', eq: false } }).item).toBeUndefined()
  })
})

describe('VisibilitySchema — the medium a component is shown on', () => {
  const decode = Schema.decodeUnknownSync(VisibilitySchema)

  test('accepts paper only and screen only', () => {
    expect(decode({ media: 'print' }).media).toBe('print')
    expect(decode({ media: 'screen' }).media).toBe('screen')
  })

  test('refuses any other medium', () => {
    expect(() => decode({ media: 'speech' })).toThrow()
  })

  test('composes with a reader gate on the same component', () => {
    const result = decode({ roles: ['manager'], media: 'print' })
    expect(result.roles).toEqual(['manager'])
    expect(result.media).toBe('print')
  })

  test('is optional — every existing visibility block decodes unchanged', () => {
    expect(decode({ when: 'authenticated' }).media).toBeUndefined()
  })
})
