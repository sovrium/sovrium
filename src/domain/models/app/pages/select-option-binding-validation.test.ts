/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

const withEditSelect = (editSelect: unknown) => ({
  name: 'users',
  path: '/users',
  components: [
    {
      type: 'table',
      columns: [{ type: 'actions', actions: [{ label: 'Change role', action: {}, editSelect }] }],
    },
  ],
})

describe('collectPageBindingViolations — editSelect options', () => {
  test('accepts a literal option list', () => {
    expect(
      collectPageBindingViolations(
        withEditSelect({ field: 'role', label: 'Role', options: [{ value: 'admin' }] })
      )
    ).toEqual([])
  })

  test('accepts a resolved option source', () => {
    expect(
      collectPageBindingViolations(
        withEditSelect({
          field: 'role',
          label: 'Role',
          optionsSource: {
            system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
            labelKey: 'name',
          },
        })
      )
    ).toEqual([])
  })

  test('rejects declaring both, naming the field', () => {
    const [violation] = collectPageBindingViolations(
      withEditSelect({
        field: 'role',
        label: 'Role',
        options: [{ value: 'admin' }],
        optionsSource: { table: 'roles', displayField: 'name' },
      })
    )

    expect(violation).toContain('"role"')
    expect(violation).toContain('keep one')
  })

  test('rejects declaring neither — a dropdown with nothing to pick', () => {
    const [violation] = collectPageBindingViolations(
      withEditSelect({ field: 'role', label: 'Role' })
    )

    expect(violation).toContain('nothing to pick')
  })
})

const withFormField = (field: unknown) => ({
  name: 'invite',
  path: '/invite',
  components: [{ type: 'form', endpoint: { url: '/api/invite' }, fields: [field] }],
})

describe('collectPageBindingViolations — form field options', () => {
  test('accepts a literal option list', () => {
    expect(
      collectPageBindingViolations(
        withFormField({ field: 'role', control: 'select', options: [{ value: 'admin' }] })
      )
    ).toEqual([])
  })

  test('accepts a resolved option source', () => {
    expect(
      collectPageBindingViolations(
        withFormField({
          field: 'role',
          control: 'select',
          optionsSource: {
            system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
            labelKey: 'name',
          },
        })
      )
    ).toEqual([])
  })

  test('rejects declaring both, naming the field', () => {
    const [violation] = collectPageBindingViolations(
      withFormField({
        field: 'role',
        control: 'select',
        options: [{ value: 'admin' }],
        optionsSource: { table: 'roles', displayField: 'name' },
      })
    )

    expect(violation).toContain('"role"')
    expect(violation).toContain('keep one')
  })

  // Unlike `editSelect`, declaring NEITHER is the ordinary case: a table-bound
  // form derives every control and its choices from the column type.
  test('accepts declaring neither — a table-bound field derives its own control', () => {
    expect(collectPageBindingViolations(withFormField({ field: 'role' }))).toEqual([])
  })
})
