/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ConfirmGateSchema,
  ConfirmInputSchema,
  ConfirmObjectSchema,
  ConfirmRoleSchema,
} from './confirm-gate'

describe('ConfirmGateSchema', () => {
  test('accepts the legacy string prompt form (back-compat)', () => {
    const result = Schema.decodeSync(ConfirmGateSchema)('Confirmer la suppression ?')
    expect(result).toBe('Confirmer la suppression ?')
  })

  test('accepts the rich object form with a separate title and message', () => {
    const result = Schema.decodeSync(ConfirmGateSchema)({
      title: "Confirmer l'effacement",
      message: "L'effacement est définitif et irréversible.",
    })
    expect(typeof result).toBe('object')
    expect((result as { title?: string }).title).toBe("Confirmer l'effacement")
  })

  test('accepts a type-to-confirm input whose matchValue is the $session.email token', () => {
    const result = Schema.decodeSync(ConfirmGateSchema)({
      title: "Confirmer l'effacement",
      message: "L'effacement est définitif et irréversible.",
      role: 'dialog',
      input: { label: 'Saisissez votre adresse e-mail', matchValue: '$session.email' },
      confirmLabel: 'Effacer',
      cancelLabel: 'Annuler',
    })
    const obj = result as { input?: { matchValue?: string }; role?: string; confirmLabel?: string }
    expect(obj.role).toBe('dialog')
    expect(obj.input?.matchValue).toBe('$session.email')
    expect(obj.confirmLabel).toBe('Effacer')
  })

  test('rejects an object form missing the required message', () => {
    expect(() =>
      Schema.decodeUnknownSync(ConfirmGateSchema)({ title: "Confirmer l'effacement" })
    ).toThrow()
  })
})

describe('ConfirmObjectSchema', () => {
  test('requires only message; title/role/input/labels are optional', () => {
    const result = Schema.decodeSync(ConfirmObjectSchema)({ message: 'Are you sure?' })
    expect(result.message).toBe('Are you sure?')
    expect(result.title).toBeUndefined()
    expect(result.role).toBeUndefined()
    expect(result.input).toBeUndefined()
  })
})

describe('ConfirmRoleSchema', () => {
  test('accepts alertdialog and dialog', () => {
    expect(Schema.decodeSync(ConfirmRoleSchema)('alertdialog')).toBe('alertdialog')
    expect(Schema.decodeSync(ConfirmRoleSchema)('dialog')).toBe('dialog')
  })

  test('rejects an unknown role', () => {
    expect(() => Schema.decodeUnknownSync(ConfirmRoleSchema)('modal')).toThrow()
  })
})

describe('ConfirmInputSchema', () => {
  test('accepts an input without matchValue (free-text acknowledgement)', () => {
    const result = Schema.decodeSync(ConfirmInputSchema)({ label: 'Type to confirm' })
    expect(result.label).toBe('Type to confirm')
    expect(result.matchValue).toBeUndefined()
  })

  test('rejects an input missing the required label', () => {
    expect(() => Schema.decodeUnknownSync(ConfirmInputSchema)({ matchValue: 'DELETE' })).toThrow()
  })
})

describe('ConfirmObjectSchema.irreversible', () => {
  test('accepts a confirm declared irreversible, and leaves the flag absent otherwise', () => {
    const decode = Schema.decodeUnknownSync(ConfirmObjectSchema)
    expect(decode({ message: 'This cannot be undone.', irreversible: true }).irreversible).toBe(
      true
    )
    expect(decode({ message: 'You can lift the ban later.' }).irreversible).toBeUndefined()
  })

  test('refuses a weight spelled as a word rather than a fact', () => {
    // `irreversible` states a fact about the action; a `variant`-style word
    // would be a second vocabulary of looks, so a string is refused.
    expect(() =>
      Schema.decodeUnknownSync(ConfirmObjectSchema)({ message: 'Gone.', irreversible: 'solid' })
    ).toThrow()
  })
})
