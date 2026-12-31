/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FIELD_SPECIMEN_COMPONENT_TYPE,
  fieldSpecimen,
  isFieldSpecimenDescriptor,
} from './field-specimen'

describe('fieldSpecimen', () => {
  test('stamps the component-type tag so no call site spells it', () => {
    const specimen = fieldSpecimen({
      fieldType: 'long-text',
      name: 'notes',
      surface: 'crud-form-island',
    })
    expect(specimen.type).toBe(FIELD_SPECIMEN_COMPONENT_TYPE)
    expect(specimen.fieldType).toBe('long-text')
    expect(specimen.name).toBe('notes')
  })

  test('carries optional presentation hints through untouched', () => {
    const specimen = fieldSpecimen({
      fieldType: 'single-select',
      name: 'status',
      surface: 'crud-form-island',
      displayLabel: 'Status',
      options: ['open', 'closed'],
      placeholder: 'Pick one',
      description: 'The row lifecycle state',
      value: 'open',
    })
    expect(specimen.options).toEqual(['open', 'closed'])
    expect(specimen.displayLabel).toBe('Status')
    expect(specimen.value).toBe('open')
  })
})

describe('isFieldSpecimenDescriptor', () => {
  test('accepts a descriptor built by the constructor', () => {
    expect(
      isFieldSpecimenDescriptor(
        fieldSpecimen({ fieldType: 'email', name: 'email', surface: 'crud-form-island' })
      )
    ).toBe(true)
  })

  test('rejects every ordinary page component', () => {
    expect(isFieldSpecimenDescriptor({ type: 'input', inputType: 'email' })).toBe(false)
    expect(isFieldSpecimenDescriptor({ type: 'container', children: [] })).toBe(false)
  })

  // The anchor rule: a specimen with no `[name]` to compare against is not a
  // specimen. Falling through the resolver renders it as a visibly empty box,
  // which is the correct outcome — a silent half-specimen would not be.
  test('rejects a tagged descriptor carrying no anchor', () => {
    expect(isFieldSpecimenDescriptor({ type: FIELD_SPECIMEN_COMPONENT_TYPE })).toBe(false)
    expect(isFieldSpecimenDescriptor({ type: FIELD_SPECIMEN_COMPONENT_TYPE, name: '' })).toBe(false)
    expect(isFieldSpecimenDescriptor({ type: FIELD_SPECIMEN_COMPONENT_TYPE, name: 7 })).toBe(false)
  })

  test('rejects non-objects', () => {
    expect(isFieldSpecimenDescriptor(undefined)).toBe(false)
    expect(isFieldSpecimenDescriptor(null)).toBe(false)
    expect(isFieldSpecimenDescriptor(FIELD_SPECIMEN_COMPONENT_TYPE)).toBe(false)
  })
})
