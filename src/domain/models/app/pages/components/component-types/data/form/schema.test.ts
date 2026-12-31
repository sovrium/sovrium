/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ConditionOperatorSchema,
  VisibleWhenSchema,
  FormFieldConfigSchema,
  FormFieldControlSchema,
  FormLayoutSchema,
} from './schema'
import { FormEndpointSchema, FormTypeLiteral, formFields } from '.'

describe('ConditionOperatorSchema', () => {
  test('should accept all valid operators', () => {
    for (const op of [
      'eq',
      'neq',
      'contains',
      'empty',
      'notEmpty',
      'gt',
      'gte',
      'lt',
      'lte',
      'in',
      'notIn',
    ] as const) {
      const result = Schema.decodeSync(ConditionOperatorSchema)(op)
      expect(result).toBe(op)
    }
  })

  test('should reject invalid operator', () => {
    expect(() => Schema.decodeUnknownSync(ConditionOperatorSchema)('greaterThan')).toThrow()
  })
})

describe('VisibleWhenSchema', () => {
  test('should accept condition with eq operator and string value', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'deliveryMethod',
      operator: 'eq',
      value: 'shipping',
    })
    expect(result.field).toBe('deliveryMethod')
    expect(result.operator).toBe('eq')
    expect(result.value).toBe('shipping')
  })

  test('should accept condition with numeric value', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'quantity',
      operator: 'neq',
      value: 0,
    })
    expect(result.value).toBe(0)
  })

  test('should accept condition with boolean value', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'isPremium',
      operator: 'eq',
      value: true,
    })
    expect(result.value).toBe(true)
  })

  test('should accept empty operator without value', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'notes',
      operator: 'empty',
    })
    expect(result.operator).toBe('empty')
    expect(result.value).toBeUndefined()
  })

  test('should accept notEmpty operator without value', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'notes',
      operator: 'notEmpty',
    })
    expect(result.operator).toBe('notEmpty')
  })

  test('should reject missing field', () => {
    expect(() =>
      Schema.decodeUnknownSync(VisibleWhenSchema)({
        operator: 'eq',
        value: 'test',
      })
    ).toThrow()
  })

  test('should reject missing operator', () => {
    expect(() =>
      Schema.decodeUnknownSync(VisibleWhenSchema)({
        field: 'status',
        value: 'active',
      })
    ).toThrow()
  })
})

describe('FormFieldConfigSchema', () => {
  test('should accept minimal field config (field only)', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'firstName',
    })
    expect(result.field).toBe('firstName')
    expect(result.label).toBeUndefined()
    expect(result.placeholder).toBeUndefined()
  })

  test('should accept field with label override', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'firstName',
      label: 'First Name',
    })
    expect(result.label).toBe('First Name')
  })

  test('should accept field with placeholder', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'email',
      placeholder: 'you@example.com',
    })
    expect(result.placeholder).toBe('you@example.com')
  })

  test('should accept field with readOnly', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'email',
      readOnly: true,
    })
    expect(result.readOnly).toBe(true)
  })

  test('should accept field with disabled', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'sku',
      disabled: true,
    })
    expect(result.disabled).toBe(true)
  })

  test('should accept field with string defaultValue', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'source',
      defaultValue: 'website',
    })
    expect(result.defaultValue).toBe('website')
  })

  test('should accept field with numeric defaultValue', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'quantity',
      defaultValue: 1,
    })
    expect(result.defaultValue).toBe(1)
  })

  test('should accept field with boolean defaultValue', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'newsletter',
      defaultValue: false,
    })
    expect(result.defaultValue).toBe(false)
  })

  test('should accept field with $variable defaultValue', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'userId',
      defaultValue: '$currentUser.id',
    })
    expect(result.defaultValue).toBe('$currentUser.id')
  })

  test('should accept field with hidden: true', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'source',
      defaultValue: 'website',
      hidden: true,
    })
    expect(result.hidden).toBe(true)
  })

  test('should accept fully configured field', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'notes',
      label: 'Additional Notes',
      placeholder: 'Enter any notes...',
      readOnly: false,
      disabled: false,
      defaultValue: '',
      hidden: false,
    })
    expect(result.field).toBe('notes')
    expect(result.label).toBe('Additional Notes')
  })

  test.each(['visibleWhen', 'requiredWhen', 'disabledWhen', 'accept', 'dropZone', 'maxFiles'])(
    'should not declare `%s`, which belongs to a forms[] entry',
    (key) => {
      // GIVEN: conditional and upload options belong to `forms[].fields[]`
      // WHEN / THEN: the page-form field schema does not name them, so a config
      // writing one here is an unknown key (explained by removed-keys)
      const config: unknown = { field: 'notes', [key]: true }
      expect(() =>
        Schema.decodeUnknownSync(FormFieldConfigSchema)(config, { onExcessProperty: 'error' })
      ).toThrow()
    }
  )

  test('should reject missing field name', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormFieldConfigSchema)({
        label: 'Name',
      })
    ).toThrow()
  })
})

describe('FormLayoutSchema', () => {
  test('should accept single-column layout', () => {
    expect(Schema.decodeSync(FormLayoutSchema)('single-column')).toBe('single-column')
  })

  test('should accept two-column layout', () => {
    expect(Schema.decodeSync(FormLayoutSchema)('two-column')).toBe('two-column')
  })

  test('should accept custom layout', () => {
    expect(Schema.decodeSync(FormLayoutSchema)('custom')).toBe('custom')
  })

  test('should reject invalid layout', () => {
    expect(() => Schema.decodeUnknownSync(FormLayoutSchema)('three-column')).toThrow()
  })
})

describe('FormFieldControlSchema / FormFieldConfigSchema.control', () => {
  test('should accept every explicit control literal', () => {
    const decode = Schema.decodeUnknownSync(FormFieldControlSchema)
    const controls = [
      'text',
      'email',
      'password',
      'number',
      'tel',
      'url',
      'textarea',
      'select',
      'switch',
    ] as const
    for (const control of controls) {
      expect(decode(control)).toBe(control)
    }
  })

  test('should reject an unknown control literal', () => {
    expect(() => Schema.decodeUnknownSync(FormFieldControlSchema)('checkbox')).toThrow()
  })

  test('should accept a field with an explicit control + select options', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'role',
      control: 'select',
      label: 'Rôle',
      options: [{ value: 'member', label: 'Membre' }, { value: 'admin' }],
    })
    expect(result).toHaveProperty('control', 'select')
    expect(result.options?.[0]?.label).toBe('Membre')
  })

  test('should accept a switch field with a boolean or a $session defaultValue', () => {
    const decode = Schema.decodeSync(FormFieldConfigSchema)
    expect(
      decode({ field: 'notifyAutomationAlerts', control: 'switch', defaultValue: true })
    ).toHaveProperty('defaultValue', true)
    expect(
      decode({
        field: 'notifyWeeklyDigest',
        control: 'switch',
        defaultValue: '$session.notifyWeeklyDigest',
      })
    ).toHaveProperty('defaultValue', '$session.notifyWeeklyDigest')
  })

  test('should reject a switch field that declares options', () => {
    expect(() =>
      Schema.decodeSync(FormFieldConfigSchema)({
        field: 'notifyAutomationAlerts',
        control: 'switch',
        options: [{ value: 'on' }],
      })
    ).toThrow(/a switch takes no options/)
  })

  test('should keep control + options optional (table-bound field still decodes)', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({ field: 'email' })
    expect(result).toHaveProperty('field', 'email')
    expect(result).not.toHaveProperty('control')
  })

  test('should reject empty select options', () => {
    expect(() =>
      Schema.decodeSync(FormFieldConfigSchema)({
        field: 'role',
        control: 'select',
        options: [],
      })
    ).toThrow()
  })

  test('should accept a system-backed optionsSource in place of a literal list', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'role',
      control: 'select',
      label: 'Role',
      optionsSource: {
        system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
        valueKey: 'name',
        labelKey: 'name',
      },
    })
    expect(result.optionsSource).toBeDefined()
    expect(result).not.toHaveProperty('options')
  })

  test('should accept a table-backed optionsSource', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'category',
      control: 'select',
      optionsSource: { table: 'categories', displayField: 'name' },
    })
    expect(result.optionsSource).toBeDefined()
  })

  // The XOR between the two lives in `collectPageBindingViolations`, not here:
  // a `Schema.check` on this struct would WRAP the node and re-key the
  // published property universe. So BOTH decode at this level, deliberately —
  // the page-level rule is what refuses them together.
  test('should decode both options and optionsSource (the XOR is a page-level rule)', () => {
    const result = Schema.decodeSync(FormFieldConfigSchema)({
      field: 'role',
      control: 'select',
      options: [{ value: 'member' }],
      optionsSource: { table: 'roles', displayField: 'name' },
    })
    expect(result.options).toHaveLength(1)
    expect(result.optionsSource).toBeDefined()
  })
})

describe('FormEndpointSchema / endpoint-bound form', () => {
  test('should accept a custom-endpoint submit with its onSuccess toast', () => {
    const result = Schema.decodeSync(FormEndpointSchema)({
      url: '/api/auth/admin/create-user',
      method: 'POST',
      responseEnvelope: 'better-auth',
      submitLabel: 'Créer le compte',
      onSuccess: { type: 'toast', message: 'Compte créé' },
      onError: { type: 'toast', variant: 'destructive', message: 'Échec' },
    })
    expect(result).toHaveProperty('url', '/api/auth/admin/create-user')
    expect(result.onSuccess?.message).toBe('Compte créé')
  })

  test('should require a url', () => {
    expect(() => Schema.decodeUnknownSync(FormEndpointSchema)({ method: 'POST' })).toThrow()
  })

  test('an endpoint-bound form component decodes without a dataSource (explicit controls)', () => {
    const FormComponentSchema = Schema.Struct({ type: FormTypeLiteral, ...formFields })
    const result = Schema.decodeUnknownSync(FormComponentSchema)({
      type: 'form',
      title: 'Ajouter un utilisateur',
      endpoint: {
        url: '/api/auth/admin/create-user',
        responseEnvelope: 'better-auth',
        submitLabel: 'Créer le compte',
        onSuccess: { type: 'toast', message: 'Compte créé' },
      },
      fields: [
        { field: 'email', control: 'email', label: 'Adresse e-mail' },
        {
          field: 'role',
          control: 'select',
          label: 'Rôle',
          options: [{ value: 'member' }, { value: 'admin' }],
        },
      ],
    })
    expect(result).toHaveProperty('type', 'form')
    expect((result as { endpoint?: { url?: string } }).endpoint?.url).toBe(
      '/api/auth/admin/create-user'
    )
  })
})

describe('formFields — side labels and the sticky save bar', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(formFields))

  test('decodes side labels with a sticky save bar', () => {
    const decoded = decode({ labelPlacement: 'side', stickyActions: true })
    expect(decoded.labelPlacement).toBe('side')
    expect(decoded.stickyActions).toBe(true)
  })

  test('refuses an unknown label placement', () => {
    expect(() => decode({ labelPlacement: 'left' })).toThrow('at ["labelPlacement"]')
  })

  test('accepts a rating control on an endpoint form field', () => {
    expect(decode({ fields: [{ field: 'score', control: 'rating' }] }).fields?.[0]?.control).toBe(
      'rating'
    )
  })
})

describe('FormFieldConfigSchema — required and length rules', () => {
  const decode = Schema.decodeUnknownSync(FormFieldConfigSchema)

  test('accepts required with a length range on a password control', () => {
    const decoded = decode({
      field: 'newPassword',
      control: 'password',
      label: 'New password',
      required: true,
      minLength: 12,
      maxLength: 128,
    })
    expect(decoded.required).toBe(true)
    expect(decoded.minLength).toBe(12)
    expect(decoded.maxLength).toBe(128)
  })

  test('accepts a length rule on a table-bound field, whose control comes from the column', () => {
    expect(decode({ field: 'nickname', minLength: 3 }).minLength).toBe(3)
  })

  test('refuses a length rule on a control nobody types text into', () => {
    expect(() => decode({ field: 'seats', control: 'number', minLength: 2 })).toThrow(
      /minLength and maxLength apply to a text, email, password or textarea control only/
    )
  })

  test('refuses a minimum above the maximum', () => {
    expect(() => decode({ field: 'code', control: 'text', minLength: 10, maxLength: 4 })).toThrow(
      /minLength must not exceed maxLength/
    )
  })

  test('refuses a zero or fractional length', () => {
    expect(() => decode({ field: 'code', control: 'text', minLength: 0 })).toThrow()
    expect(() => decode({ field: 'code', control: 'text', maxLength: 2.5 })).toThrow()
  })

  test('refuses a non-boolean required', () => {
    expect(() => decode({ field: 'code', control: 'text', required: 'yes' })).toThrow()
  })
})

describe('FormFieldConfigSchema — hidden and required', () => {
  const decode = Schema.decodeUnknownSync(FormFieldConfigSchema)

  test('refuses a hidden required field with nothing to carry, naming the field and the fix', () => {
    expect(() =>
      decode({ field: 'member_email', control: 'email', hidden: true, required: true })
    ).toThrow(
      /hidden field 'member_email' is required but has no defaultValue: give it a defaultValue or drop required/
    )
  })

  test('accepts a hidden required field once it has a defaultValue, a session reference included', () => {
    expect(
      decode({
        field: 'member_email',
        control: 'email',
        hidden: true,
        required: true,
        defaultValue: '$session.email',
      }).hidden
    ).toBe(true)
    expect(
      decode({ field: 'source', hidden: true, required: true, defaultValue: 'website' }).required
    ).toBe(true)
  })

  test('leaves a hidden optional field and a visible required field alone', () => {
    expect(decode({ field: 'source', hidden: true }).hidden).toBe(true)
    expect(decode({ field: 'email', control: 'email', required: true }).required).toBe(true)
  })
})

describe('FormFieldConfigSchema — the scale of a rating control', () => {
  const decode = Schema.decodeUnknownSync(FormFieldConfigSchema)

  test('accepts a rating field with or without max, from 1 to 10', () => {
    expect(decode({ field: 'score', control: 'rating' }).max).toBeUndefined()
    expect(decode({ field: 'score', control: 'rating', max: 10 }).max).toBe(10)
    expect(decode({ field: 'score', control: 'rating', max: 1 }).max).toBe(1)
  })

  test('refuses a max outside 1 to 10, or not a whole number', () => {
    expect(() => decode({ field: 'score', control: 'rating', max: 11 })).toThrow()
    expect(() => decode({ field: 'score', control: 'rating', max: 0 })).toThrow()
    expect(() => decode({ field: 'score', control: 'rating', max: 2.5 })).toThrow()
  })

  test('refuses max beside another control, naming the field and the fix', () => {
    expect(() => decode({ field: 'age', control: 'number', max: 5 })).toThrow(
      /max on field 'age' applies to a rating control only: set control: rating or drop max/
    )
  })
})
