/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  displayNameOf,
  knownMailDisplayNameOf,
  mailDisplayNameOf,
  monogramOf,
  withoutDisplayControls,
} from './display-name-service'

describe('displayNameOf', () => {
  test('prints the declared display name', () => {
    expect(displayNameOf({ name: 'acme-crm', displayName: 'Acme CRM' })).toBe('Acme CRM')
  })

  test('falls back to the name exactly as declared, without title-casing it', () => {
    expect(displayNameOf({ name: 'acme-crm' })).toBe('acme-crm')
  })

  test('keeps a scoped name whole', () => {
    expect(displayNameOf({ name: '@acme/crm' })).toBe('@acme/crm')
  })

  test('treats an explicit undefined as absent', () => {
    expect(displayNameOf({ name: 'acme-crm', displayName: undefined })).toBe('acme-crm')
  })
})

describe('knownMailDisplayNameOf', () => {
  test('prints the declared display name, else the name', () => {
    expect(knownMailDisplayNameOf({ name: 'acme-crm', displayName: 'Acme CRM' })).toBe('Acme CRM')
    expect(knownMailDisplayNameOf({ name: 'acme-crm' })).toBe('acme-crm')
  })

  test('is undefined for an unknown app, so the caller keeps its fallback', () => {
    expect(knownMailDisplayNameOf(undefined)).toBeUndefined()
    expect(knownMailDisplayNameOf({})).toBeUndefined()
    expect(knownMailDisplayNameOf({ name: 'acme', displayName: 'Acme\u2067 CRM' })).toBe('Acme CRM')
  })
})

describe('monogramOf', () => {
  test('takes the first letters of the first and last words', () => {
    expect(monogramOf('Acme Customer Desk')).toBe('AD')
  })

  test('splits on hyphens and underscores, and uppercases', () => {
    expect(monogramOf('acme-crm')).toBe('AC')
    expect(monogramOf('north_wind ops')).toBe('NO')
  })

  test('draws one letter for a one-word name', () => {
    expect(monogramOf('Northwind')).toBe('N')
  })

  test('keeps a letter outside the basic plane whole', () => {
    expect(monogramOf('Élan Vital')).toBe('ÉV')
  })

  test('is empty for a name with no word', () => {
    expect(monogramOf(' - ')).toBe('')
  })
})

describe('withoutDisplayControls', () => {
  test('removes C0 and C1 controls, DEL and every bidirectional control', () => {
    expect(withoutDisplayControls('a\u0000b\u001fc\u007fd\u0085e\u009ff')).toBe('abcdef')
    expect(
      withoutDisplayControls(
        '\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202eA\u2066\u2067\u2068\u2069'
      )
    ).toBe('A')
    expect(withoutDisplayControls('Bank\u202Egnp.exe')).toBe('Bankgnp.exe')
  })

  test('keeps every other character, accents and right-to-left letters included', () => {
    expect(withoutDisplayControls('Atelier Marceau — Éditions')).toBe('Atelier Marceau — Éditions')
    expect(withoutDisplayControls('شركة')).toBe('شركة')
  })
})

describe('mailDisplayNameOf', () => {
  test('is the display name without its display controls', () => {
    expect(mailDisplayNameOf({ name: 'acme', displayName: 'Acme\u202E CRM\u0000' })).toBe(
      'Acme CRM'
    )
    expect(mailDisplayNameOf({ name: 'acme-crm' })).toBe('acme-crm')
  })
})
