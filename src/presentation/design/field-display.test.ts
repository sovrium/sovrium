/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import {
  controlDescribedBy,
  controlDescriptionIds,
  fieldLockReasonId,
  resolveColumnLabel,
  declaredFieldDescription,
  declaredFieldLabel,
  fieldDescribedBy,
  fieldDescriptionId,
  resolveDisplayDescription,
  resolveDisplayLabel,
} from './field-display'

describe('declaredFieldLabel', () => {
  it('reads a declared label', () => {
    expect(
      declaredFieldLabel({ name: 'unit_price', type: 'decimal', label: 'Prix unitaire' })
    ).toBe('Prix unitaire')
  })

  it('returns undefined for a field declaring none', () => {
    expect(declaredFieldLabel({ name: 'client_ref', type: 'single-line-text' })).toBeUndefined()
  })

  // `button` spends the top-level `label` on the text printed INSIDE the button,
  // so reading it as a display name would put the caption where the field name goes.
  it('ignores a button field label, which is the button caption', () => {
    expect(declaredFieldLabel({ name: 'ship', type: 'button', label: 'Ship it' })).toBeUndefined()
  })

  it('treats a non-string or empty label as undeclared', () => {
    expect(declaredFieldLabel({ name: 'a', type: 'decimal', label: '' })).toBeUndefined()
    expect(declaredFieldLabel({ name: 'a', type: 'decimal', label: 42 })).toBeUndefined()
    expect(declaredFieldLabel(undefined)).toBeUndefined()
  })
})

describe('declaredFieldDescription', () => {
  it('reads a declared description', () => {
    expect(declaredFieldDescription({ name: 'unit_price', description: 'Excluding VAT.' })).toBe(
      'Excluding VAT.'
    )
  })

  it('returns undefined for a field declaring none', () => {
    expect(declaredFieldDescription({ name: 'client_ref' })).toBeUndefined()
    expect(declaredFieldDescription(null)).toBeUndefined()
  })
})

describe('resolveDisplayLabel', () => {
  it('prefers the surface override, then the field label, then the surface fallback', () => {
    expect(resolveDisplayLabel('Montant HT', 'Prix unitaire', 'unit_price')).toBe('Montant HT')
    expect(resolveDisplayLabel(undefined, 'Prix unitaire', 'unit_price')).toBe('Prix unitaire')
    expect(resolveDisplayLabel(undefined, undefined, 'unit_price')).toBe('unit_price')
  })

  // The fallback is per-surface on purpose: raw in the drawer/header, humanized
  // in the form control. This function must never impose one of them.
  it('returns whatever fallback the surface passes', () => {
    expect(resolveDisplayLabel(undefined, undefined, 'Unit Price')).toBe('Unit Price')
  })
})

describe('resolveDisplayDescription', () => {
  it('prefers the surface override, then the field description', () => {
    expect(resolveDisplayDescription('TTC.', 'HT.')).toBe('TTC.')
    expect(resolveDisplayDescription(undefined, 'HT.')).toBe('HT.')
  })

  it('resolves to nothing when neither is declared — no empty help-text node', () => {
    expect(resolveDisplayDescription(undefined, undefined)).toBeUndefined()
  })
})

describe('fieldDescribedBy', () => {
  it('points at the help-text node when the field has a description', () => {
    expect(fieldDescribedBy({ name: 'unit_price', description: 'Excluding VAT.' })).toEqual({
      'aria-describedby': fieldDescriptionId('unit_price'),
    })
  })

  it('emits no attribute at all when the field has none', () => {
    expect(fieldDescribedBy({ name: 'client_ref' })).toEqual({})
  })
})

describe('resolveColumnLabel', () => {
  it('prints the column override, then the field label, exactly as written', () => {
    expect(resolveColumnLabel('Prix HT', 'Unit price', 'unit_price')).toBe('Prix HT')
    expect(resolveColumnLabel(undefined, 'unit price', 'unit_price')).toBe('unit price')
  })

  it('makes the field name readable only when neither label is declared', () => {
    expect(resolveColumnLabel(undefined, undefined, 'unit_price')).toBe('Unit Price')
    expect(resolveColumnLabel(undefined, undefined, 'supersededBy')).toBe('Superseded By')
  })
})

describe('controlDescribedBy', () => {
  it('names the guidance line and the lock reason line, in that order', () => {
    expect(
      controlDescribedBy({ name: 'amount', description: 'In euros', lockReason: 'Frozen.' })
    ).toEqual({ 'aria-describedby': 'amount-description amount-lock-reason' })
    expect(controlDescribedBy({ name: 'amount', lockReason: 'Frozen.' })).toEqual({
      'aria-describedby': fieldLockReasonId('amount'),
    })
  })

  it('is empty for a control with neither', () => {
    expect(controlDescribedBy({ name: 'status' })).toEqual({})
    expect(controlDescriptionIds({ name: 'status' })).toBeUndefined()
  })
})
