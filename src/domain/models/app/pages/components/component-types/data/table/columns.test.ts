/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ColumnFormatSchema, DataTableColumnSchema, EditSelectSchema } from './columns'

describe('ColumnFormatSchema', () => {
  test('should accept valid format literals', () => {
    const decode = Schema.decodeUnknownSync(ColumnFormatSchema)
    expect(decode('currency')).toBe('currency')
    expect(decode('relative-date')).toBe('relative-date')
    expect(decode('relative-time')).toBe('relative-time')
    expect(decode('check-cross')).toBe('check-cross')
    // Binary byte sizes. Distinct from `compact`, which is SI decimal — see the
    // unit assertions in `@/domain/models/app/tables/cell-value-format.test.ts`.
    expect(decode('bytes')).toBe('bytes')
    // The time of day to the millisecond, for log and event timestamps.
    expect(decode('time-ms')).toBe('time-ms')
    // An elapsed time as one compact figure (`2 min 18 s`).
    expect(decode('duration')).toBe('duration')
    // An instant as a feed reads it: `Today 06:00`, `Oct 13, 07:30`.
    expect(decode('day-relative-time')).toBe('day-relative-time')
  })

  test('should reject invalid format', () => {
    expect(() => Schema.decodeUnknownSync(ColumnFormatSchema)('invalid')).toThrow()
  })
})

describe('DataTableColumnSchema', () => {
  test('should accept a field column', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      field: 'name',
      label: 'Name',
    })
    expect(result).toHaveProperty('field', 'name')
  })

  test('should accept an action column', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      type: 'actions',
      actions: [
        {
          label: 'Edit',
          action: { type: 'crud', operation: 'update', table: 'orders' },
        },
      ],
    })
    expect(result).toHaveProperty('type', 'actions')
  })

  test('should reject action column with empty actions', () => {
    expect(() =>
      Schema.decodeSync(DataTableColumnSchema)({
        type: 'actions',
        actions: [],
      })
    ).toThrow()
  })
})

describe('FieldColumnSchema.valueLabels', () => {
  test('should accept a field column with a raw-value -> label map', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      field: 'status',
      valueLabels: { active: 'Actif', expiring: 'Bientôt expiré', expired: 'Expiré' },
    })
    expect(result).toHaveProperty('valueLabels')
    expect((result as { valueLabels?: Record<string, string> }).valueLabels?.active).toBe('Actif')
  })

  test('should keep valueLabels optional (omitting it still decodes)', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({ field: 'status' })
    expect(result).toHaveProperty('field', 'status')
    expect(result).not.toHaveProperty('valueLabels')
  })

  test('should reject non-string label values', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataTableColumnSchema)({
        field: 'status',
        valueLabels: { active: 1 },
      })
    ).toThrow()
  })
})

describe('FieldColumnSchema.cellStyle in/notIn operators', () => {
  test('should accept the set-membership `in` operator on a cellStyle condition', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      field: 'status',
      cellStyle: [{ when: { in: ['expiring', 'expired'] }, className: 'bg-amber-50' }],
    })
    expect(result).toHaveProperty('cellStyle')
  })
})

describe('ActionColumnItemSchema.visibleWhen', () => {
  test('should accept an action with a visibleWhen `in` predicate', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      type: 'actions',
      actions: [
        {
          label: 'Renouveler',
          action: { type: 'crud', operation: 'update', table: 'subscriptions' },
          visibleWhen: { field: 'status', in: ['expiring', 'expired'] },
        },
      ],
    })
    expect(result).toHaveProperty('type', 'actions')
  })

  test('should accept an action with a visibleWhen `eq` predicate', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      type: 'actions',
      actions: [
        {
          label: 'Déconnecter',
          action: { type: 'crud', operation: 'update', table: 'connections' },
          visibleWhen: { field: 'status', eq: 'connected' },
        },
      ],
    })
    expect(result).toHaveProperty('type', 'actions')
  })

  test('should keep visibleWhen optional (an action without it still decodes)', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      type: 'actions',
      actions: [
        {
          label: 'Edit',
          action: { type: 'crud', operation: 'update', table: 'orders' },
        },
      ],
    })
    expect(result).toHaveProperty('type', 'actions')
  })

  test('should require a `field` in the visibleWhen predicate', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataTableColumnSchema)({
        type: 'actions',
        actions: [
          {
            label: 'Renouveler',
            action: { type: 'crud', operation: 'update', table: 'subscriptions' },
            visibleWhen: { in: ['expiring', 'expired'] },
          },
        ],
      })
    ).toThrow()
  })
})

describe('ActionColumnItemSchema.editSelect', () => {
  test('should accept an action item with an inline select editor', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      type: 'actions',
      actions: [
        {
          label: 'Modifier le rôle',
          editSelect: {
            field: 'role',
            label: 'Rôle',
            saveLabel: 'Enregistrer',
            options: [{ value: 'member' }, { value: 'editor' }, { value: 'admin' }],
          },
          action: {
            type: 'fetch',
            url: '/api/auth/admin/set-role',
            method: 'POST',
            body: { userId: '$record.id', role: '$record.role' },
            responseEnvelope: 'better-auth',
            onSuccess: { type: 'toast', message: 'Rôle mis à jour' },
          },
        },
      ],
    })
    expect(result).toHaveProperty('type', 'actions')
  })

  test('should accept options with optional display labels', () => {
    const result = Schema.decodeSync(EditSelectSchema)({
      field: 'role',
      label: 'Rôle',
      options: [{ value: 'editor', label: 'Éditeur' }, { value: 'member' }],
    })
    expect(result.options?.[0]?.label).toBe('Éditeur')
    expect(result.options?.[1]).not.toHaveProperty('label')
  })

  test('should accept `multiple` for a list-valued row field, and leave it absent by default', () => {
    const multi = Schema.decodeSync(EditSelectSchema)({
      field: 'groups',
      label: 'Groups',
      multiple: true,
      options: [{ value: 'facilitation' }, { value: 'coaching' }],
    })
    expect(multi.multiple).toBe(true)
    const single = Schema.decodeSync(EditSelectSchema)({
      field: 'role',
      label: 'Role',
      options: [{ value: 'member' }],
    })
    expect(single).not.toHaveProperty('multiple')
  })

  test('should reject a non-boolean `multiple`', () => {
    expect(() =>
      Schema.decodeUnknownSync(EditSelectSchema)({
        field: 'groups',
        label: 'Groups',
        multiple: 'yes',
        options: [{ value: 'facilitation' }],
      })
    ).toThrow()
  })

  test('should keep editSelect optional (an action item without it still decodes)', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      type: 'actions',
      actions: [{ label: 'Edit', action: { type: 'crud', operation: 'update', table: 'orders' } }],
    })
    expect(result).toHaveProperty('type', 'actions')
  })

  test('should reject an editSelect with an empty options list', () => {
    expect(() =>
      Schema.decodeSync(EditSelectSchema)({ field: 'role', label: 'Rôle', options: [] })
    ).toThrow()
  })

  test('should require `field` and `label` on editSelect', () => {
    expect(() =>
      Schema.decodeUnknownSync(EditSelectSchema)({ label: 'Rôle', options: [{ value: 'member' }] })
    ).toThrow()
  })
})

/** An action column carrying whatever gate the case is about. */
const column = (extra: Record<string, unknown>) => ({
  type: 'actions',
  label: 'Actions',
  actions: [
    { label: 'Ban', action: { type: 'fetch', url: '/api/auth/admin/ban-user', method: 'POST' } },
  ],
  ...extra,
})

describe('ActionColumnSchema.capability', () => {
  const decode = Schema.decodeUnknownSync(DataTableColumnSchema)

  test('accepts an action column reserved to a caller capability', () => {
    const result = decode(column({ capability: 'administer-accounts' })) as {
      capability?: string
    }
    expect(result.capability).toBe('administer-accounts')
  })

  test('accepts the other member of the closed set', () => {
    const result = decode(column({ capability: 'admin-console' })) as { capability?: string }
    expect(result.capability).toBe('admin-console')
  })

  test('an action column carrying no capability decodes unchanged', () => {
    const result = decode(column({})) as { capability?: string }
    expect(result.capability).toBeUndefined()
  })

  test('refuses a capability outside the closed set, naming the key and the type', () => {
    // An open string here would be a column that silently never renders, with
    // nothing anywhere saying why — the whole reason the set is closed.
    //
    // The message names the PATH and the expected type rather than echoing the
    // offending value: inside `DataTableColumnSchema`'s union the field-column
    // branch reports first, and Effect elides the value at that depth. The
    // offending value IS echoed at boot, where the failure is reported against
    // the whole app — which is what a pages column capability spec asserts.
    expect(() => decode(column({ capability: 'administer-account' }))).toThrow(/CallerCapability/)
    expect(() => decode(column({ capability: 'administer-account' }))).toThrow(/\["capability"\]/)
  })

  test('a FIELD column does not accept a capability', () => {
    // Deliberate: a field column renders data the grid already fetched, so
    // hiding it hides nothing. The column schema is non-strict and DROPS the
    // key rather than throwing, so the assertion here is that it does not
    // survive the decode. At APP level it is louder still — the excess-property
    // reporter refuses the boot naming the property, its position and what is
    // accepted there, which is what stops a
    // gate written in the wrong position from validating and doing nothing.
    const result = decode({
      field: 'email',
      label: 'Email',
      capability: 'administer-accounts',
    }) as Record<string, unknown>
    expect(result['capability']).toBeUndefined()
  })
})

/** One action column holding a single delete action, plus whatever `item` adds. */
const variantActionColumn = (item: Record<string, unknown>) => ({
  type: 'actions',
  actions: [
    {
      label: 'Supprimer',
      action: { type: 'crud', operation: 'delete', table: 'users' },
      ...item,
    },
  ],
})

describe('ActionColumnItemSchema.variant', () => {
  const actionColumn = variantActionColumn
  const decodeColumn = Schema.decodeUnknownSync(DataTableColumnSchema)

  test('should accept every member the canvas actually draws', () => {
    // GIVEN: the four button weights the console paints on a row or in the
    // dialog a row opens — `btn-pri`, `btn-sec`, `btn-gho`, `btn-dan`
    // WHEN / THEN: each decodes under its platform-button spelling
    for (const variant of ['default', 'secondary', 'ghost', 'destructive'] as const) {
      const result = decodeColumn(actionColumn({ variant })) as {
        readonly actions: ReadonlyArray<Record<string, unknown>>
      }
      expect(result.actions[0]?.['variant']).toBe(variant)
    }
  })

  test('should refuse the three button variants that have no drawing in a table row', () => {
    // GIVEN: `ButtonVariantSchema` carries seven members and this key admits four
    // WHEN / THEN: the three excluded ones are refused at decode rather than
    // accepted and silently painted as something else. `fab` is defined by
    // floating over the page, `link` collapses its padding to inline text, and
    // `outline` is indistinguishable from `secondary` at 24px.
    for (const variant of ['fab', 'link', 'outline'] as const) {
      expect(() => decodeColumn(actionColumn({ variant }))).toThrow()
    }
  })

  test('should leave the key undefined when omitted, so an existing grid is untouched', () => {
    // GIVEN: a grid whose action column names no variant
    // WHEN: such a column decodes
    const result = decodeColumn(actionColumn({})) as {
      readonly actions: ReadonlyArray<Record<string, unknown>>
    }
    // THEN: nothing is defaulted INTO the config. The renderer's own
    // `tone: 'neutral'` default is what paints it, so omission and
    // `variant: 'secondary'` reach the same recipe by different routes — and a
    // default written here would make the two disagree the day the recipe moves.
    expect(result.actions[0]).not.toHaveProperty('variant')
  })
})

describe('field column presentation — truncate, badgeForm, cellStyle tone', () => {
  const decode = Schema.decodeUnknownSync(DataTableColumnSchema)

  test('decodes a truncated column with an outlined chip and toned rules', () => {
    const column = decode({
      field: 'category',
      width: 132,
      truncate: true,
      badgeForm: 'outline',
      cellStyle: [
        { when: { eq: 'Overdue' }, tone: 'error' },
        { when: { eq: 'Due today' }, tone: 'warning', className: 'font-medium' },
      ],
    }) as { truncate?: boolean; badgeForm?: string; cellStyle?: readonly { tone?: string }[] }
    expect(column.truncate).toBe(true)
    expect(column.badgeForm).toBe('outline')
    expect(column.cellStyle?.map((rule) => rule.tone)).toEqual(['error', 'warning'])
  })

  test('refuses a cellStyle rule that carries neither a tone nor a className', () => {
    expect(() => decode({ field: 'state', cellStyle: [{ when: { eq: 'Draft' } }] })).toThrow(
      /needs a `tone`, a `className`, or both/
    )
  })

  test('refuses an unknown tone and an unknown badge form', () => {
    expect(() =>
      decode({ field: 'state', cellStyle: [{ when: { eq: 'x' }, tone: 'red' }] })
    ).toThrow()
    expect(() => decode({ field: 'state', badgeForm: 'pill' })).toThrow()
  })
})

describe('ActionColumnItemSchema.disabledWhen', () => {
  test('accepts an action disabled on some rows, with its reason', () => {
    const result = Schema.decodeSync(DataTableColumnSchema)({
      type: 'actions',
      actions: [
        {
          label: 'Request a call',
          action: { type: 'automation', name: 'request-call' },
          disabledWhen: { field: 'credit_balance', lt: 1 },
          disabledReason: 'This project has no credit left.',
        },
      ],
    })
    expect(result).toMatchObject({
      actions: [
        {
          disabledWhen: { field: 'credit_balance', lt: 1 },
          disabledReason: 'This project has no credit left.',
        },
      ],
    })
  })
})

describe('FieldColumnSchema.visible', () => {
  const decode = Schema.decodeUnknownSync(DataTableColumnSchema)

  test('should accept true, false and hidden', () => {
    expect(decode({ field: 'amount', visible: true })).toMatchObject({ visible: true })
    expect(decode({ field: 'amount', visible: false })).toMatchObject({ visible: false })
    expect(decode({ field: 'attempt', visible: 'hidden' })).toMatchObject({ visible: 'hidden' })
  })

  test('should reject any other value', () => {
    expect(() => decode({ field: 'attempt', visible: 'collapsed' })).toThrow()
  })
})

describe('FieldColumnSchema — secondaryField, short-id and copyLabel', () => {
  const decode = Schema.decodeUnknownSync(DataTableColumnSchema)

  test('a field column names a second field to draw under its own value', () => {
    const decoded = decode({ field: 'label', label: 'Action', secondaryField: 'code' })
    expect('secondaryField' in decoded && decoded.secondaryField).toBe('code')
  })

  test('a field column shortens an identifier and offers to copy it', () => {
    const decoded = decode({
      field: 'resource_id',
      label: 'Resource',
      format: 'short-id',
      copyLabel: 'Copy id',
    })
    expect('format' in decoded && decoded.format).toBe('short-id')
    expect('copyLabel' in decoded && decoded.copyLabel).toBe('Copy id')
  })

  test('short-id is one of the column formats', () => {
    expect(Schema.decodeSync(ColumnFormatSchema)('short-id')).toBe('short-id')
  })
})
