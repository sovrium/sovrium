/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { toUncontrolledFormProps, toUncontrolledTextareaProps } from './uncontrolled-form-props'

describe('toUncontrolledFormProps', () => {
  describe('rule 1 — a genuinely controlled element is left alone', () => {
    it('returns props untouched when onChange is present', () => {
      const props = { value: 'A', onChange: () => undefined }
      expect(toUncontrolledFormProps(props)).toBe(props)
    })

    it('returns props untouched when onInput is present', () => {
      const props = { value: 'A', onInput: () => undefined }
      expect(toUncontrolledFormProps(props)).toBe(props)
    })
  })

  describe('rule 2 — readOnly / disabled are already silent in React', () => {
    it('returns props untouched when readOnly is true', () => {
      const props = { value: 'A', readOnly: true }
      expect(toUncontrolledFormProps(props)).toBe(props)
    })

    it('returns props untouched when disabled is true', () => {
      const props = { value: 'A', disabled: true }
      expect(toUncontrolledFormProps(props)).toBe(props)
    })
  })

  describe('rule 3 — checked becomes defaultChecked', () => {
    it('renames checked and drops the controlled key', () => {
      const result = toUncontrolledFormProps({ type: 'checkbox', checked: true })
      expect(result).toEqual({ type: 'checkbox', defaultChecked: true })
      expect('checked' in result).toBe(false)
    })

    it('renames checked even for a type React exempts from the value check', () => {
      // `hasReadOnlyValue` exempts `value` on a radio, never `checked` —
      // React's `checked` guard has no type exemption at all.
      const result = toUncontrolledFormProps({ type: 'radio', value: 'r', checked: false })
      expect(result).toEqual({ type: 'radio', value: 'r', defaultChecked: false })
    })

    it('leaves a null or absent checked alone', () => {
      expect(toUncontrolledFormProps({ type: 'checkbox' })).toEqual({ type: 'checkbox' })
      expect(toUncontrolledFormProps({ checked: null })).toEqual({ checked: null })
    })
  })

  describe('rule 4 — value becomes defaultValue', () => {
    it('renames a string value and drops the controlled key', () => {
      const result = toUncontrolledFormProps({ name: 'role', value: 'Analyst' })
      expect(result).toEqual({ name: 'role', defaultValue: 'Analyst' })
      expect('value' in result).toBe(false)
    })

    it('renames a numeric value', () => {
      expect(toUncontrolledFormProps({ value: 0 })).toEqual({ defaultValue: 0 })
    })

    it('leaves an undefined or null value alone — React is already silent', () => {
      expect(toUncontrolledFormProps({ value: undefined })).toEqual({ value: undefined })
      expect(toUncontrolledFormProps({ value: null })).toEqual({ value: null })
    })

    it('preserves every unrelated prop', () => {
      const result = toUncontrolledFormProps({
        id: 'x',
        className: 'c',
        'data-testid': 't',
        value: 'v',
      })
      expect(result).toEqual({
        id: 'x',
        className: 'c',
        'data-testid': 't',
        defaultValue: 'v',
      })
    })
  })

  describe('rule 4 exemption — React `hasReadOnlyValue` types keep their value', () => {
    it.each(['button', 'checkbox', 'hidden', 'image', 'radio', 'reset', 'submit'])(
      'leaves value alone on type=%s',
      (type) => {
        const props = { type, value: 'Go' }
        expect(toUncontrolledFormProps(props)).toBe(props)
      }
    )

    it('still renames value on a non-exempt type', () => {
      expect(toUncontrolledFormProps({ type: 'text', value: 'A' })).toEqual({
        type: 'text',
        defaultValue: 'A',
      })
    })

    it('renames value when no type is given at all', () => {
      // A renderer that hardcodes the type strips it before the spread, so an
      // absent type must NOT be read as exempt.
      expect(toUncontrolledFormProps({ value: 'A' })).toEqual({ defaultValue: 'A' })
    })
  })

  describe('rule 5 — when both spellings are present, the controlled one wins', () => {
    it('keeps the value and discards the existing defaultValue', () => {
      // React emits the CONTROLLED value when both are supplied, so preserving
      // `defaultValue` instead would silence the warning while changing the
      // rendered attribute.
      const result = toUncontrolledFormProps({ value: 'controlled', defaultValue: 'uncontrolled' })
      expect(result).toEqual({ defaultValue: 'controlled' })
    })

    it('keeps the checked and discards the existing defaultChecked', () => {
      const result = toUncontrolledFormProps({ checked: true, defaultChecked: false })
      expect(result).toEqual({ defaultChecked: true })
    })
  })

  it('folds checked and value together in one pass', () => {
    const result = toUncontrolledFormProps({ type: 'text', value: 'v', checked: true })
    expect(result).toEqual({ type: 'text', defaultValue: 'v', defaultChecked: true })
  })
})

describe('toUncontrolledTextareaProps', () => {
  it('folds a string child into defaultValue', () => {
    const result = toUncontrolledTextareaProps({ name: 't', children: 'Notes' })
    expect(result).toEqual({ name: 't', defaultValue: 'Notes' })
    expect('children' in result).toBe(false)
  })

  it('folds a numeric child into defaultValue', () => {
    expect(toUncontrolledTextareaProps({ children: 0 })).toEqual({ defaultValue: 0 })
  })

  it('still applies the generic value rename', () => {
    expect(toUncontrolledTextareaProps({ value: 'V' })).toEqual({ defaultValue: 'V' })
  })

  it('leaves a non-string child alone — it has no faithful defaultValue spelling', () => {
    const children = [{ nested: true }]
    expect(toUncontrolledTextareaProps({ children })).toEqual({ children })
  })

  it('leaves children alone when a value is also present', () => {
    // React throws on that combination; turning a throw into a successful
    // render would be a behaviour change, not a silenced warning.
    const result = toUncontrolledTextareaProps({ value: 'V', children: 'T' })
    expect(result).toEqual({ defaultValue: 'V', children: 'T' })
  })

  it('leaves children alone when a defaultValue is also present', () => {
    const props = { defaultValue: 'D', children: 'T' }
    expect(toUncontrolledTextareaProps(props)).toEqual(props)
  })

  it('does not rewrite a controlled textarea', () => {
    const props = { value: 'V', onChange: () => undefined }
    expect(toUncontrolledTextareaProps(props)).toBe(props)
  })
})
