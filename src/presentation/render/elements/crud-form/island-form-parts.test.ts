/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { crudFormParts, sheetFormParts } from './island-form-parts'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'

const styles = (parts: Record<string, string>): ComponentDesignResolution =>
  ({ parts, partFloors: {} }) as unknown as ComponentDesignResolution

const fields = [
  { name: 'a', type: 'single-line-text' },
  { name: 'b', type: 'single-line-text' },
  { name: 'c', type: 'long-text' },
] as const

describe('crudFormParts: the form parts finished on the server, sent once per form', () => {
  test('nothing is added when the app declares no form part', () => {
    expect(crudFormParts(fields, undefined, undefined)).toEqual({ fields })
    expect(crudFormParts(fields, styles({}), undefined)).toEqual({ fields })
  })

  test('each distinct control class is listed once, and each field names it by index', () => {
    const { fields: indexed, formParts } = crudFormParts(
      fields,
      styles({ input: 'border-2' }),
      undefined
    )
    expect(formParts?.inputs).toHaveLength(2)
    expect(formParts?.inputs?.every((classes) => classes.includes('border-2'))).toBe(true)
    expect(indexed.map((field) => (field as { inputPart?: number }).inputPart)).toEqual([0, 0, 1])
  })

  test('an element part arrives finished over its recipe, the body under the author', () => {
    const { formParts } = crudFormParts(
      fields,
      styles({ label: 'uppercase', body: 'gap-8' }),
      'gap-2'
    )
    expect(formParts?.label).toContain('uppercase')
    expect(formParts?.body).toContain('gap-2')
    expect(formParts?.body).not.toContain('gap-8')
    expect(formParts?.inputs).toBeUndefined()
  })
})

describe('sheetFormParts: the record sheet takes the same parts', () => {
  test('a declared submit is finished over both of the sheet’s Saves', () => {
    const design = { components: { form: { parts: { submit: 'rounded-none' } } } }
    const { formParts } = sheetFormParts([], design as never)
    expect(formParts?.submit).toContain('rounded-none')
    expect(formParts?.footerSubmit).toContain('rounded-none')
    expect(formParts?.footerSubmit).toContain('font-medium')
  })

  test('entries that are not a list pass through untouched', () => {
    expect(sheetFormParts(undefined, undefined)).toEqual({ recordFields: undefined })
  })
})
