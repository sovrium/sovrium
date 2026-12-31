/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { singleRecordAddressRefusal } from './single-record-address'

const TEXT = 'single-line-text'

const appWith = (
  primaryKey?: { type?: string; fields?: readonly string[] },
  extraField?: string
) => ({
  tables: [
    {
      name: 'memberships',
      fields: [
        { name: 'tenant_ref', type: 'integer' },
        { name: 'member_ref', type: 'integer' },
        ...(extraField ? [{ name: extraField, type: TEXT }] : []),
      ],
      ...(primaryKey ? { primaryKey } : {}),
    },
  ],
})

describe('singleRecordAddressRefusal', () => {
  describe('tables that keep an id column — the verb must proceed unchanged', () => {
    test('should not refuse a table declaring no primary key at all', () => {
      // Given: the overwhelmingly common table, which gets an automatic `id`
      // When: a single-record verb asks whether it can address one record
      // Then: no refusal, so the route answers as it stands
      expect(singleRecordAddressRefusal(appWith(), 'memberships')).toBeUndefined()
    })

    test.each([['auto-increment'], ['uuid'], ['text']])(
      'should not refuse a table whose primary key is %s',
      (type) => {
        // Given: a non-composite key type — only `composite` ever reads `fields`
        expect(
          singleRecordAddressRefusal(appWith({ type, field: 'id' } as never), 'memberships')
        ).toBeUndefined()
      }
    )

    test('should not refuse a composite key that itself names id', () => {
      // Given: `id` inside the composite still leaves the `id` column in place
      const app = appWith({ type: 'composite', fields: ['id', 'tenant_ref'] })
      expect(singleRecordAddressRefusal(app, 'memberships')).toBeUndefined()
    })

    test('should not refuse a composite key on a table declaring its own id field', () => {
      // Given: an explicitly declared `id` field beats the suppression rule,
      // so the row remains addressable even under a composite key
      const app = appWith({ type: 'composite', fields: ['tenant_ref', 'member_ref'] }, 'id')
      expect(singleRecordAddressRefusal(app, 'memberships')).toBeUndefined()
    })

    test('should not refuse a composite key declaring an empty field list', () => {
      const app = appWith({ type: 'composite', fields: [] })
      expect(singleRecordAddressRefusal(app, 'memberships')).toBeUndefined()
    })
  })

  describe('tables with no single-value address — the verb must refuse', () => {
    test('should refuse and name every key column, in declaration order', () => {
      // Given: a composite key over columns other than `id`, so no `id` column
      const app = appWith({ type: 'composite', fields: ['tenant_ref', 'member_ref'] })

      // When: a single-record verb asks
      const refusal = singleRecordAddressRefusal(app, 'memberships')

      // Then: an actionable message naming BOTH columns and the table
      expect(refusal).toContain('tenant_ref')
      expect(refusal).toContain('member_ref')
      expect(refusal).toContain('memberships')
      expect(refusal).toContain('(tenant_ref, member_ref)')
    })

    test('should not reuse the driver-failure sanitizer wording', () => {
      // The 400 PostgreSQL already answers blames the caller for a column the
      // server chose. Reusing that sentence would mislead the caller while the
      // status code looked right.
      const app = appWith({ type: 'composite', fields: ['tenant_ref', 'member_ref'] })
      expect(singleRecordAddressRefusal(app, 'memberships')).not.toContain(
        'A submitted field is not recognised'
      )
    })

    test('should refuse a single-column composite key over a non-id column', () => {
      const app = appWith({ type: 'composite', fields: ['tenant_ref'] })
      expect(singleRecordAddressRefusal(app, 'memberships')).toContain('(tenant_ref)')
    })
  })

  describe('config the rule cannot speak for', () => {
    test('should not refuse when the table is absent from the config', () => {
      // A missing table is a 404 the routes already answer; pre-empting it here
      // would turn that 404 into a 400.
      const app = appWith({ type: 'composite', fields: ['tenant_ref', 'member_ref'] })
      expect(singleRecordAddressRefusal(app, 'unknown_table')).toBeUndefined()
    })

    test('should not refuse when no app config was supplied', () => {
      // Automation-driven writes call the same programs without an `app`, and
      // are never refused here.
      expect(singleRecordAddressRefusal(undefined, 'memberships')).toBeUndefined()
    })

    test('should not refuse when the config declares no tables', () => {
      expect(singleRecordAddressRefusal({}, 'memberships')).toBeUndefined()
    })
  })
})
